// /api/ask/paid end to end, through the Worker's own fetch: a real schema, a
// facilitator that is faked, and a call already made so no model is needed.
import { beforeEach, expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { terms } from '../src/x402';
import { testDb } from './d1';

const WALLET = `0x${'ab'.repeat(20)}`;
let db: D1Database;
let settled: number;
let valid: boolean;
let settles: boolean;

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const env = () => ({ DB: db, ASSETS: { fetch: async () => new Response('') }, OMEN_KEY: 'test', FACILITATOR_URL: 'https://facilitator.test', PAY_TO: WALLET }) as any;
const post = (body: unknown, nonce?: string) => {
  const ours = terms(WALLET);
  const payment = { x402Version: 2, accepted: ours, payload: { signature: '0x', authorization: { from: `0x${'cd'.repeat(20)}`, to: WALLET, value: ours.amount, nonce: `0x${nonce?.repeat(32)}` } } };
  return worker.fetch(
    new Request('https://omenagent.com/api/ask/paid', { method: 'POST', body: JSON.stringify(body), headers: nonce ? { 'payment-signature': btoa(JSON.stringify(payment)) } : {} }),
    env(), ctx,
  );
};
const madeCall = () => db.prepare("INSERT INTO calls (at, source, symbol, action) VALUES (?, 'ask', 'NVDA', 'WAIT')").bind(Math.floor(Date.now() / 1000) - 60).run();

beforeEach(() => {
  db = testDb();
  settled = 0;
  valid = settles = true;
  vi.stubGlobal('fetch', async (u: string) => {
    if (String(u).endsWith('/verify')) return Response.json(valid ? { isValid: true, payer: '0xcd' } : { isValid: false, invalidReason: 'bad_signature' });
    if (String(u).endsWith('/settle')) { settled++; return Response.json(settles ? { success: true, transaction: '0xfeed', payer: '0xcd' } : { success: false, errorReason: 'nonce_used' }); }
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
