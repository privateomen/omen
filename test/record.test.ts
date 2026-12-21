// /api/record through the Worker: what it says about calls that are not there.
import { expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { testDb } from './d1';

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

it('names missing call numbers and counts calls on tokens off the watchlist', async () => {
  vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
  vi.stubGlobal('fetch', async () => { throw new Error('no network in tests'); });
  const db = testDb();
  const add = (id: number, symbol: string) => db.prepare("INSERT INTO calls (id, at, source, symbol, action) VALUES (?, 1000, 'ask', ?, 'WAIT')").bind(id, symbol).run();
  for (const [id, s] of [[1, 'NVDA'], [2, 'TSLA'], [4, 'NVDA'], [7, 'HOOD'], [8, 'NVDA']] as const) await add(id, s);
  const res = await worker.fetch(new Request('https://omenagent.com/api/record'), { DB: db, ASSETS: { fetch: async () => new Response('') } } as any, ctx);
  vi.unstubAllGlobals();
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ calls: 4, missing: [3, 5, 6], off_list: 1 });
});
