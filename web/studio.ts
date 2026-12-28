import { encryptRequest } from './vendor/e2ee.js';

export const AGENT = '0x002ab5ca9ce6acc02ba340593a43fe96';
const ALGO = 'x25519-aes-256-gcm-hkdf-sha256';

export type Turn = { role: 'user' | 'assistant'; content: string };
export type Key = { public_key: string; quoted: boolean | null; bound?: boolean };

/** The enclave's chat key, and whether its hardware quote names it. */
export async function studioKey(API: string, signal?: AbortSignal): Promise<Key> {
  const res = await fetch(API + '/v1/studio/chat', { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  if (!res.ok) throw Error('No chat key');
  const k = await res.json();
  if (k?.algo !== ALGO || typeof k.public_key !== 'string' || !/^[0-9a-f]{64}$/.test(k.public_key)) throw new Error('bad key');
  const data = typeof k.report_data === 'string' ? k.report_data.replace(/^0x/, '').toLowerCase() : null;
  const quote = typeof k.quote === 'string' ? k.quote.replace(/^0x/, '').toLowerCase() : '';
  // Match the TDX v4 report bytes. Studio over HTTPS is still trusted for the quote itself.
  const bound = quote.startsWith('0400') && data?.length === 128 && quote.slice(1136,1264) === data;
  return { public_key: k.public_key, quoted: data == null ? null : data.startsWith(k.public_key), bound };
}

export async function studioChat(API: string, key: Key, messages: Turn[],
  { holder, payment, signal }: { holder?: string; payment?: string; signal?: AbortSignal } = {}) {
  const session = await encryptRequest({ messages, ...(holder ? { holder } : {}) }, { key: { algo: ALGO, public_key: key.public_key }, model: `studio:${AGENT}` });
  const h = session.headers;
  const res = await fetch(`${API}/v1/studio/agents/${AGENT}/chat`, {
    method: 'POST', signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ e2ee: { version: '2', client_pub_key: h['X-Client-Pub-Key'], model_pub_key: h['X-Model-Pub-Key'], nonce: h['X-E2EE-Nonce'], timestamp: h['X-E2EE-Timestamp'] }, messages: session.body.messages, ...(session.body.holder ? { holder: session.body.holder } : {}), ...(payment ? { payment } : {}) }),
  });
  if (!res.ok || !res.body) return { status: res.status, body: await res.json().catch(() => null), holder: !!holder };
  const lines = (await res.text()).split('\n').filter((l) => l.trim());
  const last = lines.length ? JSON.parse(lines[lines.length - 1]) : { status: 502, body: null };
  return { ...last, open: (c: any) => session.decryptCompletion(c), holder: !!holder };
}
