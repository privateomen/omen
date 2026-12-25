// A corrected call says so on its page and in the API, with the result it had before.
import { expect, it, vi } from 'vitest';
import { CORRECTIONS } from '../src/corrections';
import { body } from '../src/share';
import worker from '../src/worker';
import { testDb } from './d1';

const call = { id: 1379, symbol: 'AAPL', action: 'BUY', at: 1797870649, price: 341.79, target: 348, invalidation: 336, horizon_sec: 86400, closed: true, close_price: 342.048, move: 0.00075, state: 'expired', outcome: 'expired' };

it('shows the correction on the page of that call only', () => {
  expect(body({ ...call, corrected: CORRECTIONS[1379] })).toContain('Corrected 25 Dec 2026');
  expect(body({ ...call, id: 1 })).not.toContain('Corrected');
});

it('carries the old result in /api/calls', async () => {
  vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
  vi.stubGlobal('fetch', async () => { throw new Error('no network in tests'); });
  const db = testDb();
  const add = (id: number) => db.prepare("INSERT INTO calls (id, at, source, symbol, action, price, target, horizon_sec, closed_at, outcome, close_price) VALUES (?, 1000, 'scan', 'AAPL', 'BUY', 341.79, 348, 86400, 87400, 'expired', 342.048)").bind(id).run();
  await add(1378);
  await add(1379);
  const res = await worker.fetch(new Request('https://omenagent.com/api/calls?symbol=AAPL'), { DB: db, ASSETS: { fetch: async () => new Response('') } } as any, { waitUntil: () => {}, passThroughOnException: () => {} } as any);
  vi.unstubAllGlobals();
  const { calls } = (await res.json()) as any;
  expect(calls.find((c: any) => c.id === 1379).corrected.was).toMatchObject({ outcome: 'invalidated', close_price: 336 });
  expect(calls.find((c: any) => c.id === 1378).corrected).toBeUndefined();
});
