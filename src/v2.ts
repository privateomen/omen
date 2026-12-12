// Omen v2: what each scan and ask is told besides the chain (6 Dec 2026). Omen's
// judged instructions say how to answer; this goes in the task, so it needs no
// change to them:
//   1. Calls that close: every BUY or SELL gets a Target and a Horizon, which
//      the site grades (worker.ts, closeCalls).
//   2. The real stock: for each tokenized stock, the price of the share itself
//      and the token's gap to it, and whether the US market is open. Tokens trade
//      all hours; the shares do not, and a gap opened while the market is shut
//      may close when it opens (Omen is told to weigh it, not assume it).
//   3. Its own record: how its last calls on each token went, so conviction is
//      earned, not asserted.
// Prices of the shares come from Yahoo Finance's public chart endpoint; if it
// cannot be read, the task simply leaves them out.

import type { Watchlist } from './omen';

/** The share each watchlist token tracks. A token not here (WALLET, a voted-in token) has none. */
export const STOCK: Record<string, string> = {
  NVDA: 'NVDA',
  GOOGL: 'GOOGL',
  CRCL: 'CRCL',
  TSLA: 'TSLA',
  META: 'META',
  MSTR: 'MSTR',
  PLTR: 'PLTR',
  AMZN: 'AMZN',
  AAPL: 'AAPL',
};

export type Share = { price: number; open: boolean; session_end: number | null };

/** The shares behind the watchlist, now: price and whether the regular session is open. */
export async function shares(symbols: string[]): Promise<Map<string, Share>> {
  const out = new Map<string, Share>();
  const t = Date.now() / 1000;
  await Promise.all(
    symbols
      .filter((s) => STOCK[s])
      .map(async (s) => {
        const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${STOCK[s]}?range=1d&interval=1d`, {
          headers: { 'user-agent': 'Mozilla/5.0 (compatible; omenagent.com)', accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        }).catch(() => null);
        const meta = res?.ok ? ((await res.json().catch(() => null)) as any)?.chart?.result?.[0]?.meta : null;
        const price = Number(meta?.regularMarketPrice);
        if (!Number.isFinite(price) || price <= 0) return;
        const reg = meta?.currentTradingPeriod?.regular;
        const open = reg && t >= reg.start && t < reg.end;
        out.set(s, { price, open: !!open, session_end: reg?.end ?? null });
      }),
  );
  return out;
}

export type PastCall = { symbol: string; action: string; conviction: number | null; at: number; mark: string | null; gain: number | null };

const day = (at: number) => new Date(at * 1000).toISOString().slice(5, 10);
const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;

/**
 * The briefing that goes in a scan or ask, after the tokens: the shares behind
 * them, the US session, and its last calls on each, as they went.
 */
export function briefing(list: Watchlist, tokenPrices: Map<string, number | null>, stock: Map<string, Share>, past: PastCall[]): string {
  const lines: string[] = [];
  const any = [...stock.values()][0];
  if (any) lines.push(`US stock market right now: ${any.open ? 'OPEN (regular session)' : 'CLOSED. The shares are not trading; these tokens still are'}.`);
  const gaps: string[] = [];
  for (const s of Object.keys(list)) {
    const sh = stock.get(s);
    const tok = tokenPrices.get(s);
    if (!sh) continue;
    gaps.push(`${s} share $${sh.price}${tok ? `, token $${tok}, gap ${pct(tok / sh.price - 1)}` : ''}`);
  }
  if (gaps.length) lines.push(`The real shares (last price): ${gaps.join('; ')}. A gap opened while the market is closed may close when it opens: weigh it, don't assume it.`);
  const mine: string[] = [];
  for (const s of Object.keys(list)) {
    const last = past.filter((c) => c.symbol === s).slice(0, 3);
    if (!last.length) continue;
    mine.push(`${s}: ${last.map((c) => `${c.action} ${c.conviction ?? '?'}/5 on ${day(c.at)} ${c.mark ?? 'open'}${c.gain != null ? ` (${pct(c.gain)} its way)` : ''}`).join(', ')}`);
  }
  if (mine.length) lines.push(`Your own last buys and sells, as they went: ${mine.join('. ')}.`);
  lines.push(
    'For every BUY or SELL, add on its Call line, after Entry: "Target: <price>" (where the call is right) and "Horizon: <hours>h" (how long it has, 4h to 72h), and keep the Invalidation. ' +
      'Give conviction 4 or 5 only when the chain, the gap to the share and your own record on that token all agree; otherwise 3 at most. ' +
      // WAITs came back as "Conviction: 0/5" (77 before 12 Dec 2026, and 7 of 7 in gemma-4-31b's first scan); the site says 1 to 5.
      'A WAIT gets a conviction from 1 to 5 too: how sure you are that waiting is right. Never 0. ' +
      'Your calls are now graded when they close: target hit, invalidated, or expired.',
  );
  return lines.join('\n');
}
