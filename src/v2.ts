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

/** last_at: when the share last traded in a regular session (Yahoo's regularMarketTime). */
export type Share = { price: number; open: boolean; session_end: number | null; last_at?: number | null };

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
        const last = Number(meta?.regularMarketTime);
        out.set(s, { price, open: !!open, session_end: reg?.end ?? null, last_at: Number.isFinite(last) && last > 0 ? last : null });
      }),
  );
  return out;
}

export type PastCall = { symbol: string; action: string; conviction: number | null; at: number; mark: string | null; gain: number | null };

/** Omen's closed calls of one action and conviction: how they ended, and the average return in the call's direction. */
export type Graded = { action: string; conviction: number; closed: number; hit: number; invalidated: number; expired: number; avg: number };

/** Fewer closed calls than this say nothing yet. */
export const CALIBRATION_MIN = 20;

/**
 * Its whole record by action and conviction, told back to it (19 Dec 2026). The
 * last three calls per token never showed the pattern: of its first 259 closed
 * calls, 2/5 sells broke more often than they hit, and 3/5 did not.
 */
export function calibration(rows: Graded[]): string {
  const seen = rows.filter((r) => r.closed >= CALIBRATION_MIN).sort((a, b) => a.action.localeCompare(b.action) || a.conviction - b.conviction);
  if (!seen.length) return '';
  const name = (r: Graded) => `${r.action} ${r.conviction}/5`;
  const losing = seen.filter((r) => r.avg < 0).map(name);
  return (
    `All your closed calls (hit/invalidated/expired, average return): ${seen.map((r) => `${name(r)} ${r.hit}/${r.invalidated}/${r.expired} ${pct(r.avg)}`).join('; ')}.` +
    (losing.length ? ` Losing on average: ${losing.join(', ')}. Where you would give that, WAIT instead.` : '')
  );
}

const day = (at: number) => new Date(at * 1000).toISOString().slice(5, 10);
const pct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`;

/**
 * The briefing that goes in a scan or ask, after the tokens: the shares behind
 * them, the US session, and its last calls on each (`each` of them), as they went.
 */
export function briefing(list: Watchlist, tokenPrices: Map<string, number | null>, stock: Map<string, Share>, past: PastCall[], each = 3): string {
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
    const last = past.filter((c) => c.symbol === s).slice(0, each);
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

/**
 * The brief with its whole record in it, in `room` characters: the last calls per token go from three to two to one to
 * make space, since the record by conviction says more. `rest`: lines that always go in.
 */
export function fitted(make: (each: number) => string, rest: string, record: string, room: number): string {
  const join = (...l: string[]) => l.filter(Boolean).join('\n');
  for (const each of [3, 2, 1]) {
    const b = join(make(each), rest, record);
    if (b.length <= room) return b;
  }
  return join(make(1), rest);
}
