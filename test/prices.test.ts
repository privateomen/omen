// The share-price guard: the check itself, and what it does to an open call on the grading cron.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTING_WATCHLIST } from '../src/omen';
import { soundPairs } from '../src/prices';
import type worker from '../src/worker';
import { testDb } from './d1';

const AAPL = STARTING_WATCHLIST.AAPL;
const WALLET = STARTING_WATCHLIST.WALLET;
const pair = (address: string, priceUsd: string) => ({ baseToken: { address }, priceUsd, liquidity: { usd: 120000 }, priceChange: { h24: 0 }, volume: { h24: 1 } });

describe('soundPairs', () => {
  const list = { AAPL, WALLET };
  it('refuses a price far from the share and keeps an ordinary gap', () => {
    const { kept, refused } = soundPairs([pair(AAPL, '69.84'), pair(AAPL, '360'), pair(AAPL, 'x')], list, { AAPL: 342 });
    expect(kept.map((p) => p.priceUsd)).toEqual(['360']);
    expect(refused.map((r) => r.symbol)).toEqual(['AAPL', 'AAPL']);
  });
  it('matches addresses in any case', () => {
    expect(soundPairs([pair(AAPL.toLowerCase(), '69.84')], list, { AAPL: 342 }).kept).toEqual([]);
  });
  it('checks nothing without a share price', () => {
    expect(soundPairs([pair(AAPL, '69.84'), pair(WALLET, '0.02')], list, {}).refused).toEqual([]);
  });
});

describe('the grading cron', () => {
  const T = Date.UTC(2026, 11, 1, 12);
  beforeEach(() => {
    vi.useFakeTimers({ now: T, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** One open AAPL buy (target 348, invalidation 336), graded at this token price. */
  const grade = async (token: string, yahoo: boolean, known?: number) => {
    // A fresh worker each time: it keeps the last prices in memory.
    vi.resetModules();
    const w = (await import('../src/worker')).default as typeof worker;
    vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
    vi.stubGlobal('fetch', async (u: string | URL | Request) => {
      const url = String(u instanceof Request ? u.url : u);
      if (url.includes('dexscreener.com')) return Response.json([pair(AAPL, token)]);
      if (url.includes('yahoo.com') && yahoo) return Response.json({ chart: { result: [{ meta: { regularMarketPrice: 342 } }] } });
      throw new Error('no network in tests');
    });
    const db = testDb();
    await db.prepare("INSERT INTO calls (id, at, source, symbol, action, price, target, invalidation, horizon_sec) VALUES (1, ?, 'scan', 'AAPL', 'BUY', 341.79, 348, 336, 86400)").bind(T / 1000 - 3600).run();
    if (known) await db.prepare("INSERT INTO state (key, value) VALUES ('share_refs', ?)").bind(JSON.stringify({ at: 0, prices: { AAPL: known } })).run();
    const wait: Promise<unknown>[] = [];
    await (w as any).scheduled({ cron: '*/15 * * * *', scheduledTime: T }, { DB: db }, { waitUntil: (p: Promise<unknown>) => wait.push(p), passThroughOnException: () => {} });
    await Promise.allSettled(wait);
    return (await db.prepare('SELECT outcome FROM calls WHERE id = 1').first<{ outcome: string | null }>())!.outcome;
  };

  it('does not close a call on a wrong price', async () => expect(await grade('69.84', true)).toBeNull());
  it('still holds it with the last known share price when Yahoo is down', async () => expect(await grade('69.84', false, 340)).toBeNull());
  it('still closes a call on a real one', async () => expect(await grade('335.5', true)).toBe('invalidated'));
});
