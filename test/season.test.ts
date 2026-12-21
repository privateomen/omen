// Christmas: when each phase runs, and what a paid ask costs through them.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import worker from '../src/worker';
import { terms } from '../src/x402';
import { CLOSES, NIGHT_ATOMIC, REOPENS, SNOW_FROM, phaseAt, priceAt } from '../src/season';
import { giftPage, listMain, wants, type Closed } from '../src/xmas';
import { testDb } from './d1';

const WALLET = `0x${'ab'.repeat(20)}`;
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
let db: D1Database;
let asked: string[];
const env = () => ({ DB: db, ASSETS: { fetch: async () => new Response('') }, OMEN_KEY: 'test', FACILITATOR_URL: 'https://facilitator.test', PAY_TO: WALLET }) as any;
const ask = (signed?: string) => {
  const payment = signed && { x402Version: 2, accepted: terms(WALLET, signed), payload: { signature: '0x', authorization: { from: `0x${'cd'.repeat(20)}`, to: WALLET, value: signed, nonce: `0x${'11'.repeat(32)}` } } };
  return worker.fetch(new Request('https://omenagent.com/api/ask/paid', { method: 'POST', body: JSON.stringify(payment ? { symbol: 'NVDA' } : {}), headers: payment ? { 'payment-signature': btoa(JSON.stringify(payment)) } : {} }), env(), ctx);
};
const at = async (t: number) => {
  vi.setSystemTime(t * 1000);
  await db.prepare("INSERT INTO calls (at, source, symbol, action) VALUES (?, 'ask', 'NVDA', 'WAIT')").bind(t - 60).run();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  db = testDb();
  asked = [];
  vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
    if (String(u).endsWith('/verify')) return Response.json({ isValid: true, payer: '0xcd' });
    if (String(u).endsWith('/settle')) { asked.push(JSON.parse(String(init?.body)).paymentRequirements.amount); return Response.json({ success: true, transaction: '0xfeed', payer: '0xcd' }); }
    throw new Error(`no network in tests: ${u}`);
  });
});
afterEach(() => void vi.useRealTimers());

it('runs each phase between its own two moments, and nothing outside them', () => {
  expect([SNOW_FROM - 1, SNOW_FROM, CLOSES - 1, CLOSES, REOPENS - 1, REOPENS].map(phaseAt)).toEqual([null, 'snow', 'snow', 'night', 'night', null]);
  expect([CLOSES - 1, CLOSES, REOPENS].map(priceAt)).toEqual(['50000', '37500', '50000']);
});

it('ignores the preview switch in production', () => {
  expect(wants(new URL('https://omenagent.com/?xmas=night'), undefined, SNOW_FROM - 1)).toBeNull();
});

it('quotes the lower price in the 402 while the market is closed', async () => {
  await at(CLOSES + 60);
  const body = (await (await ask()).json()) as any;
  expect(body.accepts[0].amount).toBe(NIGHT_ATOMIC);
  expect(body.price.amount).toBe(0.0375);
  expect(body.regular_price).toBe(0.05);
  expect(body.message).toContain('0.0375 USDG');
});

it.each([
  ['the night price at night', CLOSES + 60, '37500', 200, 0.0375],
  ['the price quoted just before the close', CLOSES + 60, '50000', 200, 0.05],
  ['the night price just after reopening', REOPENS + 60, '37500', 200, 0.0375],
  ['the night price long after', REOPENS + 3600, '37500', 402, 0],
  ['the night price before the close', CLOSES - 60, '37500', 402, 0],
  ['less than either', CLOSES + 60, '30000', 402, 0],
])('%s', async (_, t, signed, status, charged) => {
  await at(t);
  const res = await ask(signed);
  expect(res.status).toBe(status);
  expect(asked).toEqual(status === 200 ? [signed] : []);
  if (status === 200) expect(((await res.json()) as any).payment.charged).toBe(charged);
});

it('puts each closed call on the list its outcome earned', () => {
  const c = (id: number, outcome: string, action = 'BUY'): Closed => ({ id, symbol: `T${id}`, action, conviction: 3, price: 100, close_price: 102, outcome, closed_at: 1 });
  const [, nice, naughty] = listMain([c(1, 'hit'), c(2, 'invalidated', 'SELL'), c(3, 'expired')]).split('<section');
  expect(nice).toContain('/c/1"');
  expect(naughty).toContain('/c/2"');
  expect(naughty).toContain('-2.00%');
  expect(nice! + naughty).not.toContain('/c/3"');
  expect(naughty).toContain('1 more ran out of time');
});

it('has something to say when there is nothing to wrap or list', () => {
  expect(giftPage([])).toContain('no public call to wrap');
  expect(listMain([])).toContain('No call has hit its target yet.');
});

it('never styles a piece of the page with a class the whole page carries', () => {
  const css = readFileSync('public/xmas.css', 'utf8');
  expect(css).not.toMatch(/\.xm-snow/);
});
