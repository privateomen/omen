// A live swap quote from Stoa (stoadex.com) on the page of an open BUY or SELL (17 Dec 2026).
//
// GET /api/v1/quote, free, no key, 60 requests a minute. Omen only reads the
// price: no taker is sent, so no transaction is built here, and no referrer, so
// Omen earns nothing from a swap. Whoever wants the swap makes it on Stoa, with
// their own wallet.

import { USDG } from './x402';

const API = 'https://stoadex.com/api/v1/quote';
const SIZE_USD = 100;
/** Stoa says a quote is good for 30 seconds; visitors inside that time share one. */
export const QUOTE_SEC = 30;
/**
 * The API does not return the token's decimals, so 18 is assumed. A quote this
 * far from the market price means another number of decimals, or a pool with
 * hardly anything in it: not shown either way.
 */
const MAX_OFF = 0.25;

export type Quote = {
  side: 'BUY' | 'SELL';
  symbol: string;
  pay: number;
  get: number;
  venues: string[];
  impact_pct: number | null;
  fee_bps: number | null;
  quoted_at: number;
  valid_sec: number;
  url: string;
};

const whole = (raw: unknown, decimals: number): number => (typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) / 10 ** decimals : NaN);

/** Quote $100 of `token`: USDG into it for a BUY, out of it for a SELL. Null when there is no route or no usable answer. */
export async function stoaQuote(side: 'BUY' | 'SELL', symbol: string, token: string, price: number | null): Promise<Quote | null> {
  if (price == null || !(price > 0)) return null;
  const buy = side === 'BUY';
  // Six significant digits: the amount shown, the amount quoted and the amount in the link are the same.
  const pay = buy ? SIZE_USD : Number((SIZE_USD / price).toPrecision(6));
  const raw = buy ? BigInt(SIZE_USD) * 10n ** 6n : BigInt(Math.round(pay * 1e9)) * 10n ** 9n;
  const [sell, get] = buy ? [USDG, token] : [token, USDG];
  try {
    const res = await fetch(`${API}?${new URLSearchParams({ chain: 'robinhood', sellToken: sell, buyToken: get, amount: String(raw) })}`, {
      headers: { accept: 'application/json', 'user-agent': 'omenagent.com' },
      signal: AbortSignal.timeout(8000),
    });
    const q = (await res.json()) as any;
    if (!res.ok) {
      if (res.status !== 422) console.error(`[stoa] ${symbol} ${res.status} ${String(q?.error ?? '').slice(0, 120)}`);
      return null;
    }
    const out = whole(q.amountOut, buy ? 18 : 6);
    const at = buy ? pay / out : out / pay;
    if (!(out > 0) || Math.abs(at / price - 1) > MAX_OFF) {
      console.error(`[stoa] ${symbol} ${side} at ${at}, market ${price}: not shown`);
      return null;
    }
    const venues = (Array.isArray(q.route?.legs) ? q.route.legs : []).map((l: any) => l?.name).filter((n: unknown) => typeof n === 'string').map((n: string) => n.slice(0, 40));
    return {
      side,
      symbol,
      pay,
      get: out,
      venues,
      impact_pct: typeof q.priceImpactPct === 'number' ? q.priceImpactPct : null,
      fee_bps: typeof q.fee?.protocolBps === 'number' ? q.fee.protocolBps : null,
      quoted_at: typeof q.quotedAt === 'number' ? q.quotedAt : Math.floor(Date.now() / 1000),
      valid_sec: typeof q.validForSeconds === 'number' ? q.validForSeconds : QUOTE_SEC,
      url: `https://stoadex.com/trade?${new URLSearchParams({ chain: 'robinhood', sell, buy: get, amount: String(pay) })}`,
    };
  } catch (e) {
    console.error(`[stoa] ${symbol} ${e instanceof Error ? e.name : 'error'}`);
    return null;
  }
}

/** A quote belongs under a BUY or SELL that still runs. Calls from before v2 have no deadline and never close: none for them. */
export const quotable = (c: { action: string; at: number; closed_at?: number | null; horizon_sec?: number | null }, now: number): boolean =>
  (c.action === 'BUY' || c.action === 'SELL') && c.closed_at == null && !!c.horizon_sec && c.at + c.horizon_sec > now;
