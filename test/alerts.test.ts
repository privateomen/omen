// Alerts: who hears what, when, and that a message opens with the browser's keys only.
import { createDecipheriv, createECDH, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, verify } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCode, sendAlerts, takeCode } from '../src/alerts';
import { publicKey, readSub, sender, type Sent } from '../src/push';
import worker from '../src/worker';
import { testDb } from './d1';

const T = 1_800_000_000;
const EARLY = 1800;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/';

const browser = () => {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
};
const key = () => {
  const { kty, crv, d, x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as any;
  return { kty, crv, d, x, y };
};
/** What the browser does with the body, written from RFC 8291 with Node's crypto, not ours. */
const unseal = (b: ReturnType<typeof browser>, body: Uint8Array) => {
  const buf = Buffer.from(body), salt = buf.subarray(0, 16), theirs = buf.subarray(21, 21 + buf[20]), sealed = buf.subarray(21 + buf[20]);
  const ikm = hkdfSync('sha256', b.ecdh.computeSecret(theirs), b.auth, Buffer.concat([Buffer.from('WebPush: info\0'), b.ecdh.getPublicKey(), theirs]), 32);
  const k = hkdfSync('sha256', Buffer.from(ikm), salt, 'Content-Encoding: aes128gcm\0', 16), iv = hkdfSync('sha256', Buffer.from(ikm), salt, 'Content-Encoding: nonce\0', 12);
  const d = createDecipheriv('aes-128-gcm', Buffer.from(k), Buffer.from(iv));
  d.setAuthTag(sealed.subarray(-16));
  const out = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
  expect(out.at(-1)).toBe(2);
  return JSON.parse(out.subarray(0, -1).toString());
};

describe('push', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('seals a message only the browser opens, and signs for its push service', async () => {
    const b = browser(), k = key();
    let seen: any;
    vi.stubGlobal('fetch', async (url: string, init: any) => { seen = { url, init }; return new Response(null, { status: 201 }); });
    expect(await sender(k)({ endpoint: `${ENDPOINT}a`, ...b.keys }, { title: 'BUY NVDA' }, 60)).toBe('ok');
    expect(unseal(b, seen.init.body)).toEqual({ title: 'BUY NVDA' });
    const [, jwt, pub] = /^vapid t=(\S+), k=(\S+)$/.exec(seen.init.headers.authorization)!;
    const [h, p, sig] = jwt.split('.');
    expect(pub).toBe(publicKey(k));
    expect(JSON.parse(Buffer.from(p, 'base64url').toString()).aud).toBe('https://fcm.googleapis.com');
    const pubKey = createPublicKey({ key: { kty: k.kty, crv: k.crv, x: k.x, y: k.y }, format: 'jwk' });
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))).toBe(true);
  });

  it('reports a dead browser as gone, and tries a busy service twice', async () => {
    const sub = { endpoint: `${ENDPOINT}a`, ...browser().keys };
    vi.stubGlobal('fetch', async () => new Response(null, { status: 410 }));
    expect(await sender(key())(sub, {}, 60)).toBe('gone');
    let n = 0;
    vi.stubGlobal('fetch', async () => new Response(null, { status: n++ ? 201 : 503 }));
    expect(await sender(key())(sub, {}, 60)).toBe('ok');
  });

  it('takes addresses of the browsers’ push services only', () => {
    const keys = browser().keys;
    for (const ok of [`${ENDPOINT}x`, 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(readSub({ endpoint: ok, keys })).not.toBeNull();
    for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com/x', 'https://omenagent.com/api/ask', 'https://127.0.0.1/x', '']) expect(readSub({ endpoint: bad, keys })).toBeNull();
    expect(readSub({ endpoint: `${ENDPOINT}x`, keys: { ...keys, auth: 'AAAA' } })).toBeNull();
  });
});

describe('who hears what', () => {
  let db: D1Database, heard: Record<string, any[]>, reply: (who: string) => Sent, holding: string[];
  beforeEach(() => { db = testDb(); heard = {}; reply = () => 'ok'; holding = ['0xHOLDER']; });
  const sub = (who: string, o: { symbols?: string[]; wallet?: string; at?: number } = {}) =>
    db.prepare('INSERT INTO push_subs (endpoint, p256dh, auth, symbols, wallet, at) VALUES (?, ?, ?, ?, ?, ?)').bind(who, 'p', 'a', o.symbols ? JSON.stringify(o.symbols) : null, o.wallet ?? null, o.at ?? T - 9000).run();
  const call = (id: number, symbol: string, action = 'BUY', o: { at?: number; source?: string } = {}) =>
    db.prepare('INSERT INTO calls (id, at, source, symbol, action, price, target, invalidation, horizon_sec, conviction) VALUES (?, ?, ?, ?, ?, 100, 110, 95, 86400, 3)').bind(id, o.at ?? T, o.source ?? 'scan', symbol, action).run();
  const run = (now: number, holders = async () => new Set(holding)) =>
    sendAlerts({ db, now, earlySec: EARLY, holders, push: async (s, m) => { const r = reply(s.endpoint); if (r === 'ok') (heard[s.endpoint] ??= []).push(m); return r; } });

  it('tells holders at once and everyone else when the call opens, each of them once', async () => {
    await sub('holder', { wallet: '0xHOLDER' });
    await sub('public');
    await sub('sold', { wallet: '0xSOLD' });
    await call(1, 'NVDA');
    await run(T + 10);
    expect(heard.holder).toHaveLength(1);
    expect(heard.holder[0]).toMatchObject({ title: 'BUY NVDA 3/5' });
    expect(heard.public).toBeUndefined();
    expect(heard.sold).toBeUndefined();
    await run(T + EARLY); // the last second it is held
    expect(heard.public).toBeUndefined();
    await run(T + EARLY + 1);
    await run(T + EARLY + 300);
    expect(heard.public).toHaveLength(1);
    expect(heard.sold).toHaveLength(1);
    expect(heard.holder).toHaveLength(1);
  });

  it('gives a holder the call at opening when the early one did not arrive', async () => {
    await sub('holder', { wallet: '0xHOLDER' });
    await call(1, 'NVDA');
    reply = () => 'failed';
    await run(T + 10);
    reply = () => 'ok';
    await run(T + EARLY + 1);
    expect(heard.holder).toHaveLength(1);
  });

  it('keeps the early alert for the next run when the chain cannot be read', async () => {
    await sub('holder', { wallet: '0xHOLDER' });
    await call(1, 'NVDA');
    await expect(run(T + 10, async () => { throw new Error('rpc 429'); })).rejects.toThrow();
    await run(T + 300);
    expect(heard.holder).toHaveLength(1);
  });

  it('leaves out WAIT calls, asked calls, other stocks and news from before they signed up', async () => {
    await sub('picky', { symbols: ['TSLA'] });
    await sub('late', { at: T + EARLY + 60 });
    await call(1, 'NVDA');
    await call(2, 'TSLA', 'WAIT');
    await call(3, 'TSLA', 'BUY', { source: 'ask' });
    await run(T + EARLY + 120);
    expect(heard).toEqual({});
    await call(4, 'TSLA', 'SELL', { at: T + 200 });
    await run(T + 200 + EARLY + 1);
    expect(heard.picky.map((n) => n.title)).toEqual(['SELL TSLA 3/5']);
  });

  it('puts one scan in one alert, and says how calls ended, misses too', async () => {
    await sub('public');
    await call(1, 'NVDA');
    await call(2, 'TSLA', 'SELL');
    await run(T + EARLY + 1);
    expect(heard.public).toHaveLength(1);
    expect(heard.public[0].title).toBe('2 new calls');
    await db.prepare("UPDATE calls SET closed_at = ?, outcome = 'invalidated', close_price = 95 WHERE id = 1").bind(T + 4000).run();
    await run(T + 4001);
    await run(T + 4002);
    expect(heard.public).toHaveLength(2);
    expect(heard.public[1]).toMatchObject({ title: 'BUY NVDA broke its level', body: 'Called at 100, closed at 95: -5.0% before fees.', url: '/c/1' });
  });

  it('does not let a close give away a call that is still held', async () => {
    await sub('public');
    await call(1, 'NVDA');
    await db.prepare("UPDATE calls SET closed_at = ?, outcome = 'hit', close_price = 110 WHERE id = 1").bind(T + 900).run();
    await run(T + 901);
    expect(heard).toEqual({});
    await run(T + EARLY + 1);
    expect(heard.public.map((n) => n.title)).toEqual(['BUY NVDA hit its target']);
  });

  it('sends nothing older than an hour after an outage, and forgets a dead browser', async () => {
    await sub('public');
    await call(1, 'NVDA');
    await run(T + EARLY + 3700);
    expect(heard).toEqual({});
    await call(2, 'NVDA', 'BUY', { at: T + 8000 });
    reply = () => 'gone';
    await run(T + 8000 + EARLY + 1);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM push_subs').first<{ n: number }>())!.n).toBe(0);
  });

  it('gives a code that works once, for ten minutes', async () => {
    const code = await makeCode(db, '0xHOLDER', T);
    expect(await takeCode(db, 'WRONGONE', T)).toBeNull();
    expect(await takeCode(db, ` ${code.slice(0, 4).toLowerCase()} ${code.slice(4)}`, T + 60)).toBe('0xHOLDER');
    expect(await takeCode(db, code, T + 61)).toBeNull();
    expect(await takeCode(db, await makeCode(db, '0xHOLDER', T), T + 601)).toBeNull();
  });
});

describe('/api/alerts', () => {
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
  let env: any, pushed: number, status: number;
  beforeEach(() => {
    pushed = 0; status = 201;
    vi.stubGlobal('fetch', async (u: any) => { if (String(u).startsWith(ENDPOINT)) { pushed++; return new Response(null, { status }); } throw new Error('no network in tests'); });
    env = { DB: testDb(), ALERTS_KEY: JSON.stringify(key()), ASSETS: { fetch: async () => new Response('') } };
  });
  afterEach(() => vi.unstubAllGlobals());
  const api = async (path: string, body?: unknown, method = body ? 'POST' : 'GET') => {
    const res = await worker.fetch(new Request(`https://omenagent.com/api/alerts${path}`, { method, body: body ? JSON.stringify(body) : undefined }), env, ctx);
    return { status: res.status, body: (await res.json()) as any };
  };
  const subscription = { endpoint: `${ENDPOINT}me`, keys: browser().keys };

  it('signs up, changes the stocks without a second hello, and forgets', async () => {
    expect((await api('')).body.key).toHaveLength(87);
    expect((await api('', { subscription, symbols: ['NVDA', 'NOPE'] })).body).toEqual({ on: true, symbols: ['NVDA'], early: false });
    expect((await api('', { subscription, symbols: null })).body).toEqual({ on: true, symbols: null, early: false });
    expect(pushed).toBe(1);
    expect((await api('/status', { endpoint: subscription.endpoint })).body.on).toBe(true);
    expect((await api('', { endpoint: subscription.endpoint }, 'DELETE')).body).toEqual({ on: false });
    expect((await api('/status', { endpoint: subscription.endpoint })).body).toEqual({ on: false });
  });

  it('keeps nothing when the first message is refused, or the code is wrong', async () => {
    status = 403;
    expect((await api('', { subscription, symbols: null })).status).toBe(502);
    status = 201;
    expect((await api('', { subscription, symbols: null, code: 'ABCD2345' })).status).toBe(400);
    expect((await api('/status', { endpoint: subscription.endpoint })).body).toEqual({ on: false });
  });

  it('gives a code to a proven holder only, and is shut without a key', async () => {
    expect((await api('/code', {})).status).toBe(403);
    delete env.ALERTS_KEY;
    expect((await api('')).status).toBe(503);
  });
});
