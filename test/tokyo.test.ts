import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generatePrivateKey } from 'viem/accounts';
import { season, tradeTokyo } from '../src/tokyo';
import { testDb } from './d1';

const NOW = Date.UTC(2026, 11, 16, 15) / 1000; // a Wednesday
let db: D1Database;
let sent: any[];
let refuse: boolean;
const state = new Map<string, string>();

const run = (open: boolean | null = true, now = NOW) =>
  tradeTokyo({ db, key: generatePrivateKey(), state: { get: async (k) => state.get(k) ?? null, set: async (k, v) => void state.set(k, v) }, marketOpen: async () => open, waferOk: async () => true, now });
const call = (action: string, at = NOW - 60, symbol = 'NVDA', conviction = 4) =>
  db.prepare("INSERT INTO calls (at, source, symbol, action, price, target, invalidation, horizon_sec, conviction, why) VALUES (?, 'scan', ?, ?, 190, 206, 181, 86400, ?, 'See https://example.com for more')").bind(at, symbol, action, conviction).run();

beforeEach(() => {
  db = testDb();
  sent = [];
  refuse = false;
  state.clear();
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const { name, arguments: args } = JSON.parse(String(init.body)).params;
    const answer = name === 'wallet_nonce' ? { nonce: 'n', message: 'Sign in n' } : name === 'wallet_login' ? { token: 't', expires: Date.now() + 7 * 86_400_000 } : refuse ? { ok: false, error: 'stale price' } : { ok: true };
    if (name === 'exchange_trade') sent.push(args);
    return Response.json({ result: { content: [{ text: JSON.stringify(answer) }] } });
  });
});
afterEach(() => vi.unstubAllGlobals());

it('counts weeks from Monday, UTC', () => {
  expect(season(NOW)).toBe('2026-12-14');
  expect(season(Date.UTC(2026, 11, 20, 23, 59) / 1000)).toBe('2026-12-14');
  expect(season(Date.UTC(2026, 11, 21) / 1000)).toBe('2026-12-21');
});

it('trades only while the market is known to be open', async () => {
  await call('BUY');
  expect(await run(false)).toBe('market closed');
  expect(await run(null)).toBe('market closed');
  expect(sent).toEqual([]);
});

it('opens a BUY long by conviction, once, with no link in the reason', async () => {
  await call('BUY');
  await run();
  await run();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ symbol: 'NVDA', side: 'buy', usd: 1600 });
  expect(sent[0].reason).not.toContain('http');
  expect(sent[0].reason.length).toBeLessThanOrEqual(280);
});

it('turns around when a newer call replaces the old one', async () => {
  await call('BUY', NOW - 3600);
  await run();
  await call('SELL');
  await run();
  expect(sent.map((s) => [s.side, s.usd ?? 'all'])).toEqual([['buy', 1600], ['sell', 'all'], ['short', 1600]]);
});

it('opens nothing from a SELL that a newer WAIT followed', async () => {
  await call('SELL', NOW - 4 * 3600, 'CRCL');
  await call('WAIT', NOW - 60, 'CRCL');
  expect(await run()).toBe('nothing to do');
  expect(sent).toEqual([]);
});

it('keeps an open position through a later WAIT', async () => {
  await call('BUY', NOW - 3600);
  await run();
  await call('WAIT');
  expect(await run()).toBe('nothing to do');
  expect(sent).toHaveLength(1);
});

it('leaves old calls, WAITs and stocks Tokyo does not list alone', async () => {
  await call('BUY', NOW - 9 * 3600);
  await call('WAIT', NOW, 'TSLA');
  await call('BUY', NOW, 'WALLET');
  expect(await run()).toBe('nothing to do');
});

it('stops after three refusals', async () => {
  refuse = true;
  await call('BUY');
  for (let i = 0; i < 5; i++) await run();
  expect(sent).toHaveLength(3);
});
