// Market closed (24 Dec 2026): omenagent.com/closed and /api/closed. While the US
// market is shut the shares stop and their tokens on Robinhood Chain keep trading,
// so a gap opens between the two. This board shows, for each stock token, its
// price now against the share's last regular price, and the calls Omen has made
// on it since the close. Shares from Yahoo Finance's chart endpoint (v2.ts,
// shares), tokens from the DEX pairs /markets reads. Only public calls are
// counted; a scan's calls join once holders have had them. Nothing here feeds
// a call; Omen already gets the gap in its task (v2.ts, briefing).

import type { Share } from './v2';

export type BoardCall = { id: number; action: string; conviction: number | null; at: number; target: number | null; invalidation: number | null; outcome: string | null };
export type BoardRow = {
  symbol: string;
  token: number | null;
  share: number | null;
  /** token / share - 1; null when either price is missing. */
  gap: number | null;
  calls: { buy: number; sell: number; wait: number };
  latest: BoardCall | null;
};
export type Board = {
  /** True while the regular session of any share is open. */
  open: boolean;
  /** The latest last-regular-trade time across the shares: when the board's gaps began. */
  closed_since: number | null;
  /** When the shares reopen, only where the date is known (the holiday calendar); otherwise null. */
  reopens: number | null;
  rows: BoardRow[];
  at: number;
};

/** Calls since the close, newest first. */
export function buildBoard(
  stocks: string[],
  tokens: Map<string, number | null>,
  shares: Map<string, Share>,
  calls: (BoardCall & { symbol: string })[],
  reopens: number | null,
  t: number,
): Board {
  // Yahoo's trading window can show a normal day on a holiday or an early close, so a share
  // counts as trading only when it also traded in the last hour.
  const open = [...shares.values()].some((s) => s.open && s.last_at != null && t - s.last_at < 3600);
  const lasts = [...shares.values()].map((s) => s.last_at).filter((x): x is number => x != null);
  const closed_since = open || !lasts.length ? null : Math.max(...lasts);
  const rows = stocks.map((symbol): BoardRow => {
    const token = tokens.get(symbol) ?? null;
    const share = shares.get(symbol)?.price ?? null;
    const mine = closed_since == null ? [] : calls.filter((c) => c.symbol === symbol && c.at >= closed_since);
    const count = (a: string) => mine.filter((c) => c.action === a).length;
    const { symbol: _, ...latest } = mine[0] ?? ({} as BoardCall & { symbol: string });
    return {
      symbol,
      token,
      share,
      gap: token != null && share ? token / share - 1 : null,
      calls: { buy: count('BUY'), sell: count('SELL'), wait: count('WAIT') },
      latest: mine.length ? (latest as BoardCall) : null,
    };
  });
  // Widest gap first, either way; rows with no gap last.
  rows.sort((a, b) => (b.gap == null ? -1 : a.gap == null ? 1 : Math.abs(b.gap) - Math.abs(a.gap)));
  return { open, closed_since, reopens: open || reopens == null || reopens <= t ? null : reopens, rows, at: t };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pct = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(2)}%`;
const money = (n: number | null) => (n == null ? '—' : `$${n >= 100 ? n.toFixed(2) : n.toPrecision(4)}`);
const tone = (n: number) => (Math.abs(n) < 0.0005 ? 'flat' : n > 0 ? 'up' : 'down');
const when = (t: number) => {
  const d = new Date(t * 1000);
  return `${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}, ${d.toISOString().slice(11, 16)} UTC`;
};
const hours = (s: number) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} minutes` : `${Math.round(s / 3600)} hours`);
const LABEL: Record<string, string> = { hit: 'hit target', invalidated: 'invalidated', expired: 'expired' };

export const closedTitle = (b: Board) => (b.open ? 'Omen: the market is open' : 'Omen: the market is closed');
export function closedDescription(b: Board): string {
  if (b.open || b.closed_since == null) return 'US stocks are trading. When they stop, this board shows how far each stock token on Robinhood Chain moves from its share, and what Omen calls in those hours.';
  const wide = b.rows.find((r) => r.gap != null);
  return `US stocks closed ${hours(b.at - b.closed_since)} ago; their tokens on Robinhood Chain did not.${wide ? ` Widest gap now: ${wide.symbol} ${pct(wide.gap!)} from its share.` : ''} Not financial advice.`;
}

export function closedMain(b: Board): string {
  const head = `<p class="label mono">${b.open ? 'US market open' : b.closed_since ? `US market closed since ${when(b.closed_since)}` : 'US market closed'}</p>
  <h1 class="page-title">${b.open ? 'The shares are trading' : 'The shares stopped. <em>The tokens did not.</em>'}</h1>`;
  const lede = b.open
    ? 'This board is for the hours the US market is shut. Then each stock token keeps trading on Robinhood Chain while its share stands still, and the gap between the two shows here, next to every call I make in those hours.'
    : `Each stock token on Robinhood Chain against its share's last regular price, and every call I have made on it since the close.${b.reopens ? ` The shares reopen ${when(b.reopens)}.` : ' The gaps stand until the shares reopen.'}`;
  const rows = b.rows
    .map((r) => {
      const c = r.latest;
      const n = r.calls.buy + r.calls.sell + r.calls.wait;
      const made = n ? `${r.calls.buy} buy · ${r.calls.sell} sell · ${r.calls.wait} wait` : b.open ? '' : 'none yet';
      const last = c
        ? `<a class="tag ${esc(c.action.toLowerCase())}" href="/c/${c.id}" title="Call #${c.id}, ${esc(when(c.at))}">${esc(c.action)}</a>${c.outcome ? ` <span class="state mono ${esc(c.outcome)}">${esc(LABEL[c.outcome] ?? c.outcome)}</span>` : ''}`
        : '';
      return `<tr><td><a class="sym" href="/c/${c?.id ?? ''}"${c ? '' : ' aria-disabled="true"'}>${esc(r.symbol)}</a></td><td class="r num${b.open ? '' : ' hide-s'}">${money(r.token)}</td><td class="r num hide-s">${money(r.share)}</td><td class="r num">${r.gap == null ? '—' : `<span class="move ${tone(r.gap)}">${pct(r.gap)}</span>`}</td>${b.open ? '' : `<td class="mono cl-gap cl-calls">${made}</td><td class="cl-last">${last}</td>`}</tr>`;
    })
    .join('')
    // A symbol with no call yet links nowhere.
    .replace(/<a class="sym" href="\/c\/" aria-disabled="true">([^<]*)<\/a>/g, '<span class="sym">$1</span>');
  return `<main class="wrap page">
  ${head}
  <p class="page-lede">${lede}</p>
  <div class="table-wrap"><table class="markets rec">
    <thead><tr><th>Token</th><th class="r${b.open ? '' : ' hide-s'}">Token now</th><th class="r hide-s">Share, last</th><th class="r">Gap</th>${b.open ? '' : '<th class="cl-gap cl-calls">Calls since the close</th><th class="cl-last">Latest</th>'}</tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
  <div class="chips big"><a class="chip" href="/markets">All markets</a><a class="chip" href="/alerts">Get alerts</a><a class="chip" href="/record">The record</a></div>
  <p class="note">A gap that opens while the market is shut can close when it opens, or not. I'm told the gap before every call and asked to weigh it, not to assume it closes. Even so, many of my buys in those hours aim at the last share price, and each of those is a bet that it closes. Share prices are the last regular-session price from Yahoo Finance, token prices from the deepest pair on Robinhood Chain. A scan's calls show here 30 minutes after it, once $OMEN holders have had them. Not financial advice.</p>
</main>`;
}
