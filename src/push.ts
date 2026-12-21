// Web Push: one encrypted message to one browser (RFC 8291, aes128gcm), signed
// with Omen's own key (VAPID, RFC 8292). The push service carries the message
// and cannot read it. Keys are made by tools/setup-alerts.sh.

export type Sub = { endpoint: string; p256dh: string; auth: string };
export type Sent = 'ok' | 'gone' | 'failed';
/** The private key as a JWK: kty, crv, d, x, y. */
export type PushKey = { kty: string; crv: string; d: string; x: string; y: string };

const text = new TextEncoder();
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** The key a browser subscribes with: the uncompressed point, base64url. */
export const publicKey = (k: PushKey) => b64u(join(new Uint8Array([4]), unb64u(k.x), unb64u(k.y)));

// Only the browsers' own push services. Anything else could point the Worker at an address of the caller's choosing.
const HOSTS = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/];

/** A subscription as a browser gives it, or null when it is not one. */
export function readSub(raw: any): Sub | null {
  try {
    const u = new URL(String(raw?.endpoint));
    const p256dh = String(raw?.keys?.p256dh), auth = String(raw?.keys?.auth);
    if (u.protocol !== 'https:' || u.port || u.username || u.href.length > 1000 || !HOSTS.some((h) => h.test(u.hostname))) return null;
    const point = unb64u(p256dh);
    if (point.length !== 65 || point[0] !== 4 || unb64u(auth).length !== 16) return null;
    return { endpoint: u.href, p256dh, auth };
  } catch {
    return null;
  }
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

/** The request body: salt, record size, our one-time public key, then the sealed message. */
export async function seal(sub: Sub, message: string): Promise<Uint8Array> {
  const theirs = unb64u(sub.p256dh);
  const once = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const ours = new Uint8Array((await crypto.subtle.exportKey('raw', once.publicKey)) as ArrayBuffer);
  const peer = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer } as any, once.privateKey, 256));
  const ikm = await hkdf(unb64u(sub.auth), shared, join(text.encode('WebPush: info\0'), theirs, ours), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12);
  // 2 closes the last (only) record.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(text.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed);
}

async function vapid(key: PushKey, aud: string): Promise<string> {
  const part = (o: unknown) => b64u(text.encode(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://omenagent.com' })}`;
  const signer = await crypto.subtle.importKey('jwk', { ...key, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, text.encode(unsigned));
  return `vapid t=${unsigned}.${b64u(new Uint8Array(sig))}, k=${publicKey(key)}`;
}

/** A sender for one pass: it signs once for each push service, and tries a busy one a second time. */
export function sender(key: PushKey): (sub: Sub, message: object, ttl: number) => Promise<Sent> {
  const signed = new Map<string, Promise<string>>();
  return async (sub, message, ttl) => {
    const aud = new URL(sub.endpoint).origin;
    if (!signed.has(aud)) signed.set(aud, vapid(key, aud));
    const authorization = await signed.get(aud)!;
    for (let go = 0; go < 2; go++) {
      const res = await fetch(sub.endpoint, {
        method: 'POST',
        redirect: 'manual',
        headers: { authorization, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: String(ttl), urgency: 'high' },
        body: await seal(sub, JSON.stringify(message)),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (res?.ok) return 'ok';
      if (res && (res.status === 404 || res.status === 410)) return 'gone';
      if (res && res.status < 500 && res.status !== 429) {
        console.error(`[push] ${aud} ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
        return 'failed';
      }
    }
    return 'failed';
  };
}
