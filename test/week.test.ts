import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { calibration, fitted, type Graded } from '../src/v2';
import { readWeek, tally, weekMain, weekStart } from '../src/week';
import { testDb } from './d1';

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const at = (s: string) => Date.parse(s) / 1000;
const NOW = at('2026-12-19T06:00:00Z');
const MON = at('2026-12-14T00:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW * 1000, toFake: ['Date'] });
  vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
  vi.stubGlobal('fetch', async () => { throw new Error('no network in tests'); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function site(path: string) {
  const db = testDb();
  const add = (id: number, o: { symbol?: string; action?: string; price?: number; close?: number; outcome?: string; closed: number; made?: number; source?: string }) =>
    db.prepare('INSERT INTO calls (id, at, source, symbol, action, conviction, price, target, invalidation, horizon_sec, closed_at, outcome, close_price) VALUES (?, ?, ?, ?, ?, 3, ?, 1, 1, 3600, ?, ?, ?)')
      .bind(id, o.made ?? o.closed - 7200, o.source ?? 'scan', o.symbol ?? 'NVDA', o.action ?? 'BUY', o.price ?? 100, o.closed, o.outcome ?? 'hit', o.close ?? 102).run();
  await add(1, { closed: MON - 1 });
  await add(2, { closed: MON });
  await add(3, { closed: MON + 86_400, action: 'SELL', close: 103, outcome: 'invalidated' });
  await add(4, { closed: MON + 86_400, symbol: 'HOOD' });
  await add(5, { closed: NOW - 60, made: NOW - 600 });
  const html = '<title>x</title><body data-page="calls"><main class="wrap page">old</main></body>';
  return worker.fetch(new Request(`https://omenagent.com${path}`), { DB: db, ASSETS: { fetch: async () => new Response(html) } } as any, ctx);
}

it('weeks begin on Monday, 00:00 UTC', () => {
  expect(weekStart(MON)).toBe(MON);
  expect(weekStart(MON - 1)).toBe(MON - 7 * 86_400);
  expect(readWeek('2026-12-14', NOW)).toBe(MON);
  for (const bad of ['2026-12-15', '2026-12-21', '2026-02-30', '14-12-2026', '']) expect(readWeek(bad, NOW)).toBeNull();
});

it('counts the calls that closed in the week, on the watchlist, and none still with holders', async () => {
  const w: any = await (await site('/api/week')).json();
  expect(w).toMatchObject({ start: '2026-12-14', end: '2026-12-21', running: true, closed: 2, hit: 1, invalidated: 1, expired: 0, pnl: -1 });
  expect(w.calls.map((c: any) => c.id)).toEqual([2, 3]);
  expect(w.by_action.SELL).toMatchObject({ closed: 1, pnl: -3 });
});

it('serves earlier weeks, and refuses what is not one', async () => {
  expect(((await (await site('/api/week?start=2026-12-07')).json()) as any).closed).toBe(1);
  expect((await site('/api/week?start=2026-12-15')).status).toBe(400);
  expect((await site('/week/2026-12-15')).status).toBe(302);
});

it('the page shows the misses too, and no link before the first week', async () => {
  const html = await (await site('/week/2026-12-14')).text();
  expect(html).toContain('Invalidated');
  expect(html).toContain('/week/2026-12-07');
  expect(html).not.toContain('Week after');
  const old = await (await site('/week/2026-12-07')).text();
  expect(old).not.toContain('Week before');
  expect(old).toContain('Week after');
  expect(weekMain(tally([], MON, NOW), null)).toContain('No call has closed in this week yet.');
});

it('tells Omen which of its calls lose on average, once there are enough', () => {
  const g = (action: string, conviction: number, closed: number, avg: number): Graded => ({ action, conviction, closed, hit: 1, invalidated: 2, expired: 3, avg });
  const line = calibration([g('SELL', 2, 50, -0.003), g('BUY', 3, 112, 0.009), g('SELL', 4, 2, -0.004)]);
  expect(line).toContain('BUY 3/5 1/2/3 +0.9%; SELL 2/5 1/2/3 -0.3%');
  expect(line).toContain('Losing on average: SELL 2/5.');
  expect(line).not.toContain('4/5');
  expect(calibration([g('BUY', 3, 19, 0.1)])).toBe('');
  expect(calibration([g('BUY', 3, 40, 0.1)])).not.toContain('WAIT');
});

it('makes room for the record by telling fewer past calls, never by going over', () => {
  const make = (each: number) => 'x'.repeat(each * 100);
  expect(fitted(make, 'rest', 'record', 400)).toBe(`${make(3)}\nrest\nrecord`);
  expect(fitted(make, 'rest', 'record', 250)).toBe(`${make(2)}\nrest\nrecord`);
  expect(fitted(make, '', 'record', 105)).toBe(make(1));
});
