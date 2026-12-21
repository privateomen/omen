// The quote under an open call: it must be Stoa's own number, for the right direction, or nothing at all.
import { afterEach, expect, it, vi } from 'vitest';
import { quotable, stoaQuote } from '../src/stoa';
import { USDG } from '../src/x402';

const TSLA = '0x322F0929c4625eD5bAd873c95208D54E1c003b2d';
const answer = (over = {}) => ({ amountOut: '270691734685129860', priceImpactPct: 0.0142, route: { legs: [{ name: 'Metric' }] }, fee: { protocolBps: 2 }, quotedAt: 1797486349, validForSeconds: 30, ...over });
const serve = (body: unknown, status = 200) => {
  const asked: URL[] = [];
  vi.stubGlobal('fetch', async (u: string) => { asked.push(new URL(u)); return Response.json(body, { status }); });
  return asked;
};
afterEach(() => vi.unstubAllGlobals());

it('quotes a BUY from USDG into the token, with no wallet and no referrer', async () => {
  const asked = serve(answer());
  const q = await stoaQuote('BUY', 'TSLA', TSLA, 369.5);
  expect(q).toMatchObject({ pay: 100, venues: ['Metric'], impact_pct: 0.0142, fee_bps: 2, quoted_at: 1797486349 });
  expect(q!.get).toBeCloseTo(0.27069, 5);
  expect(Object.fromEntries(asked[0].searchParams)).toEqual({ chain: 'robinhood', sellToken: USDG, buyToken: TSLA, amount: '100000000' });
  expect(Object.fromEntries(new URL(q!.url).searchParams)).toEqual({ chain: 'robinhood', sell: USDG, buy: TSLA, amount: '100' });
});

it('quotes a SELL from the token into USDG, the same amount everywhere', async () => {
  const asked = serve(answer({ amountOut: '99712000' }));
  const q = await stoaQuote('SELL', 'TSLA', TSLA, 369.5);
  expect(q).toMatchObject({ pay: 0.270636, get: 99.712 });
  expect(asked[0].searchParams.get('sellToken')).toBe(TSLA);
  expect(asked[0].searchParams.get('amount')).toBe('270636000000000000');
  expect(new URL(q!.url).searchParams.get('amount')).toBe('0.270636');
});

it('shows nothing when Stoa has no route, fails, or answers far from the market', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  serve({ error: 'No route' }, 422);
  expect(await stoaQuote('BUY', 'TSLA', TSLA, 369.5)).toBeNull();
  serve({ error: 'slow down' }, 429);
  expect(await stoaQuote('BUY', 'TSLA', TSLA, 369.5)).toBeNull();
  serve(answer({ amountOut: '270691' }));
  expect(await stoaQuote('BUY', 'TSLA', TSLA, 369.5)).toBeNull();
  serve(answer({ amountOut: undefined }));
  expect(await stoaQuote('BUY', 'TSLA', TSLA, 369.5)).toBeNull();
  vi.stubGlobal('fetch', async () => { throw new Error('down'); });
  expect(await stoaQuote('BUY', 'TSLA', TSLA, 369.5)).toBeNull();
  expect(await stoaQuote('BUY', 'TSLA', TSLA, null)).toBeNull();
});

it('belongs only under a BUY or SELL that still runs', () => {
  const c = { action: 'BUY', at: 1000, horizon_sec: 100, closed_at: null };
  expect(quotable(c, 1050)).toBe(true);
  expect(quotable({ ...c, action: 'WAIT' }, 1050)).toBe(false);
  expect(quotable({ ...c, closed_at: 1040 }, 1050)).toBe(false);
  expect(quotable(c, 1100)).toBe(false);
  expect(quotable({ ...c, horizon_sec: null }, 1050)).toBe(false);
});
