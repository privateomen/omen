// /api/ask/paid end to end, through the Worker's own fetch: a real schema, a
// facilitator that is faked, and a call already made so no model is needed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { terms } from '../src/x402';
import { testDb } from './d1';

const WALLET = `0x${'ab'.repeat(20)}`;
let db: D1Database;
let settled: number;
let valid: boolean;
let settles: boolean;
let tasks: string[];
const ANSWER = 'NVDA  $200.00  (24h +1.00%)  liq $1.10M  vol $2.62M\nCall: BUY   Entry: 199 to 201   Invalidation: 194   Conviction: 2/5   Target: 206   Horizon: 24h\nWhy: Fine. Risk: Thin.';

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const env = () => ({ DB: db, ASSETS: { fetch: async () => new Response('<main class="wrap page"></main>') }, OMEN_KEY: 'test', FACILITATOR_URL: 'https://facilitator.test', PAY_TO: WALLET }) as any;
const post = (body: unknown, nonce?: string) => {
  const ours = terms(WALLET);
  const payment = { x402Version: 2, accepted: ours, payload: { signature: '0x', authorization: { from: `0x${'cd'.repeat(20)}`, to: WALLET, value: ours.amount, nonce: `0x${nonce?.repeat(32)}` } } };
  return worker.fetch(
    new Request('https://omenagent.com/api/ask/paid', { method: 'POST', body: JSON.stringify(body), headers: nonce ? { 'payment-signature': btoa(JSON.stringify(payment)) } : {} }),
    env(), ctx,
  );
};
const madeCall = () => db.prepare("INSERT INTO calls (at, source, symbol, action) VALUES (?, 'ask', 'NVDA', 'WAIT')").bind(Math.floor(Date.now() / 1000) - 60).run();

// Outside the Christmas weeks: the season dresses pages with HTMLRewriter, which only the Workers runtime has.
afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 1, 12), toFake: ['Date'] });
  db = testDb();
  settled = 0;
  tasks = [];
  valid = settles = true;
  vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
    if (String(u).endsWith('/verify')) return Response.json(valid ? { isValid: true, payer: '0xcd' } : { isValid: false, invalidReason: 'bad_signature' });
    if (String(u).endsWith('/settle')) { settled++; return Response.json(settles ? { success: true, transaction: '0xfeed', payer: '0xcd' } : { success: false, errorReason: 'nonce_used' }); }
    if (String(u).endsWith('/task')) { tasks.push(JSON.parse(String(init?.body)).task); return Response.json({ ok: true, answer: ANSWER, run: { at: 1, spent: '20000' } }); }
    if (String(u).endsWith('/public')) return Response.json({ id: 'omen', model: 'm', runs: [] });
    throw new Error(`no network in tests: ${u}`);
  });
});

it('answers a probe with the terms', async () => {
  const res = await post({});
  expect(res.status).toBe(402);
  expect(((await res.json()) as any).accepts[0].payTo).toBe(WALLET);
});

it('refuses an unknown token before any payment', async () => {
  const res = await post({ symbol: 'NOPE' });
  expect(res.status).toBe(400);
  expect(res.headers.get('payment-required')).toBeNull();
});

it('charges once for a delivered call, with the receipt', async () => {
  await madeCall();
  const res = await post({ symbol: 'NVDA' }, '11');
  const body = (await res.json()) as any;
  expect(res.status).toBe(200);
  expect(body.call.symbol).toBe('NVDA');
  expect(body.payment).toMatchObject({ charged: 0.05, tx: '0xfeed' });
  expect(res.headers.get('payment-response')).toBeTruthy();
  expect(settled).toBe(1);
});

it('does not deliver twice on one payment, even at the same moment', async () => {
  await madeCall();
  const all = await Promise.all([post({ symbol: 'NVDA' }, '22'), post({ symbol: 'NVDA' }, '22')]);
  expect(all.map((r) => r.status).sort()).toEqual([200, 402]);
  expect((await post({ symbol: 'NVDA' }, '22')).status).toBe(402);
  expect(settled).toBe(1);
});

it('keeps a payment that failed to settle from being tried again', async () => {
  await madeCall();
  settles = false;
  await post({ symbol: 'NVDA' }, '33');
  const again = await post({ symbol: 'NVDA' }, '33');
  expect(((await again.json()) as any).error).toBe('payment_used');
});

it('turns down a payment the facilitator refuses, and settles nothing', async () => {
  await madeCall();
  valid = false;
  const res = await post({ symbol: 'NVDA' }, '44');
  expect(res.status).toBe(402);
  expect(settled).toBe(0);
});

describe('while a scan call is with holders', () => {
  beforeEach(() => vi.stubGlobal('caches', { default: { put: async () => {}, match: async () => undefined } }));
  const scanned = () => db.prepare("INSERT INTO calls (at, source, symbol, action, price, target, invalidation, conviction, why) VALUES (?, 'scan', 'NVDA', 'SELL', 200, 190, 207, 5, 'held')").bind(Math.floor(Date.now() / 1000) - 300).run();
  const get = async (path: string) => worker.fetch(new Request(`https://omenagent.com${path}`), env(), ctx);

  it('still offers a paid ask, so a marketplace check sees the terms', async () => {
    await scanned();
    expect((await post({ symbol: 'NVDA' })).status).toBe(402);
  });

  it('makes the buyer a call of their own, and gives neither call away', async () => {
    await scanned();
    const res = await post({ symbol: 'NVDA' }, '55');
    const body = (await res.json()) as any;
    expect(res.status).toBe(200);
    expect(body.call).toMatchObject({ symbol: 'NVDA', action: 'BUY', source: 'ask' });
    expect(body.call).not.toHaveProperty('public_at');
    expect(settled).toBe(1);
    // Omen was not told of the held call, and the public list shows neither.
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).not.toContain('SELL 5/5');
    const list = (await (await get('/api/calls?symbol=NVDA')).json()) as any;
    expect(list.calls).toEqual([]);
    expect(await (await get("/c/2")).text()).toContain('holders first');
  });

  it('does not hand the buyer\'s call to a free ask, and does to the next buyer', async () => {
    await scanned();
    await post({ symbol: 'NVDA' }, '66');
    const free = await worker.fetch(new Request('https://omenagent.com/api/ask', { method: 'POST', body: '{"symbol":"NVDA"}' }), env(), ctx);
    expect(await free.json()).toMatchObject({ early: true, symbol: 'NVDA' });
    const next = (await (await post({ symbol: 'NVDA' }, '77')).json()) as any;
    expect(next).toMatchObject({ fresh: true, call: { action: 'BUY' } });
    expect(tasks).toHaveLength(1);
  });

  it('opens the buyer\'s call when the window ends', async () => {
    const t = Math.floor(Date.now() / 1000);
    await db.prepare("INSERT INTO calls (at, source, symbol, action, public_at) VALUES (?, 'ask', 'NVDA', 'WAIT', ?)").bind(t - 600, t - 1).run();
    expect(((await (await get('/api/calls?symbol=NVDA')).json()) as any).calls).toHaveLength(1);
  });
});
