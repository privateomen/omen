// One week of closed calls (19 Dec 2026): omenagent.com/week is the week
// running now, /week/<Monday> any earlier one, /api/week the same as JSON. A
// week runs Monday 00:00 UTC to Monday 00:00 UTC and holds the calls that
// CLOSED in it, whenever they were made. The grading is the record's own
// (closeCalls): nothing is judged a second time here.

const DAY = 86_400;
const WEEK = 7 * DAY;
/** 1970-01-05 was a Monday. */
const MONDAY = 4 * DAY;
const STAKE = 100;

export type WeekCall = { id: number; symbol: string; action: string; conviction: number | null; price: number; close_price: number; outcome: string; closed_at: number };
type Side = { closed: number; hit: number; invalidated: number; expired: number; pnl: number };
export type Week = Side & { start: string; end: string; running: boolean; stake: number; avg_return: number | null; by_action: { BUY: Side; SELL: Side }; by_conviction: Record<string, Side>; calls: (WeekCall & { gain: number })[] };

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
const cents = (n: number) => Math.round(n * 100) / 100;

/** The Monday, 00:00 UTC, of the week `t` falls in. */
export const weekStart = (t: number) => Math.floor((t - MONDAY) / WEEK) * WEEK + MONDAY;

/** "2026-12-14" to that Monday; null when it is not a Monday that has begun. */
export function readWeek(s: string, now: number): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00Z`) / 1000;
  return Number.isFinite(t) && iso(t) === s && weekStart(t) === t && t <= now ? t : null;
}

/** The return in the call's direction: a falling price is a gain for a sell. */
export const gainOf = (c: Pick<WeekCall, 'action' | 'price' | 'close_price'>) => (c.close_price / c.price - 1) * (c.action === 'BUY' ? 1 : -1);

const side = (): Side => ({ closed: 0, hit: 0, invalidated: 0, expired: 0, pnl: 0 });

/** `rows`: the calls closed in the week starting at `start`. */
export function tally(rows: WeekCall[], start: number, now: number): Week {
  const all = side();
  const by_action = { BUY: side(), SELL: side() };
  const by_conviction: Record<string, Side> = {};
  const calls = rows.map((c) => ({ ...c, gain: gainOf(c) })).sort((a, b) => b.gain - a.gain || a.id - b.id);
  let sum = 0;
  for (const c of calls) {
    sum += c.gain;
    for (const s of [all, by_action[c.action as 'BUY' | 'SELL'], (by_conviction[String(c.conviction ?? '?')] ??= side())]) {
      s.closed++;
      s[c.outcome as 'hit' | 'invalidated' | 'expired']++;
      s.pnl += STAKE * c.gain;
    }
  }
  for (const s of [all, by_action.BUY, by_action.SELL, ...Object.values(by_conviction)]) s.pnl = cents(s.pnl);
  return { start: iso(start), end: iso(start + WEEK), running: now < start + WEEK, stake: STAKE, ...all, avg_return: calls.length ? sum / calls.length : null, by_action, by_conviction, calls };
}

export async function loadWeek(db: D1Database, symbols: string[], start: number, now: number, held: string, cutoff: number): Promise<Week> {
  const { results } = await db
    .prepare(`SELECT id, symbol, action, conviction, price, close_price, outcome, closed_at FROM calls WHERE closed_at >= ? AND closed_at < ? AND close_price IS NOT NULL AND price > 0 AND action != 'WAIT' AND symbol IN (${symbols.map(() => '?').join(',')}) AND NOT (${held})`)
    .bind(start, start + WEEK, ...symbols, cutoff)
    .all<WeekCall>();
  return tally(results, start, now);
}

const usd = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`;
const pct = (v: number) => `${v < 0 ? '−' : '+'}${Math.abs(v * 100).toFixed(2)}%`;
const dots = (n: number | null) => (n ? '●'.repeat(n) + '○'.repeat(5 - n) : '');
const LABEL: Record<string, string> = { hit: 'Hit target', invalidated: 'Invalidated', expired: 'Expired' };
const named = (s: string) => {
  const d = new Date(`${s}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}`;
};
const lastDay = (w: Week) => named(iso(Date.parse(`${w.end}T00:00:00Z`) / 1000 - DAY));

export const weekTitle = (w: Week) => `Omen: the week of ${named(w.start)}`;
export function weekDescription(w: Week): string {
  if (!w.closed) return 'No call has closed in this week.';
  return `${w.closed} calls closed${w.running ? ' so far' : ''}: ${w.hit} hit their target, ${w.invalidated} invalidated, ${w.expired} expired. $${w.stake} in each, on paper: ${usd(w.pnl)}. Not financial advice.`;
}

const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
const sideRow = (name: string, s: Side) =>
  `<tr><td>${name}</td><td class="r num">${s.closed}</td><td class="r num">${s.hit}</td><td class="r num">${s.invalidated}</td><td class="r num hide-s">${s.expired}</td><td class="r num"><span class="move ${tone(s.pnl)}">${usd(s.pnl)}</span></td></tr>`;

/** The page's main block. `first`: the Monday of the first week with a closed call. */
export function weekMain(w: Week, first: string | null): string {
  const t = Date.parse(`${w.start}T00:00:00Z`) / 1000;
  const nav = [
    first && w.start > first ? `<a class="chip" href="/week/${iso(t - WEEK)}">← Week before</a>` : '',
    w.running ? '' : `<a class="chip" href="/week/${iso(t + WEEK)}">Week after →</a>`,
    '<a class="chip" href="/record">All weeks together</a>',
  ].join('');
  const head = `<p class="label mono">${named(w.start)} to ${lastDay(w)}, UTC${w.running ? ' · still running' : ''}</p>
  <h1 class="page-title">The week</h1>`;
  if (!w.closed) return `<main class="wrap page">\n  ${head}\n  <p class="page-lede">No call has closed in this week${w.running ? ' yet' : ''}.</p>\n  <div class="chips big">${nav}</div>\n</main>`;
  const thead = (what: string) => `<thead><tr><th>${what}</th><th class="r">Closed</th><th class="r">Hit</th><th class="r">Invalidated</th><th class="r hide-s">Expired</th><th class="r" title="With $${w.stake} in each call, on paper">Paper</th></tr></thead>`;
  const sides = (['BUY', 'SELL'] as const).filter((a) => w.by_action[a].closed).map((a) => sideRow(`<span class="tag ${a.toLowerCase()}">${a}</span>`, w.by_action[a])).join('');
  const convs = Object.entries(w.by_conviction).sort(([a], [b]) => b.localeCompare(a)).map(([k, s]) => sideRow(k === '?' ? 'Not given' : `<span class="conv" title="Conviction ${esc(k)} of 5">${dots(Number(k))}</span>`, s)).join('');
  const rows = w.calls
    .map((c) => `<tr><td><a class="sym" href="/c/${c.id}">${esc(c.symbol)}</a> <span class="tag ${esc(c.action.toLowerCase())}">${esc(c.action)}</span></td><td class="hide-s"><span class="conv" title="Conviction ${c.conviction ?? '?'} of 5">${dots(c.conviction)}</span></td><td><span class="state mono ${esc(c.outcome)}">${esc(LABEL[c.outcome] ?? c.outcome)}</span></td><td class="r num"><span class="move ${tone(c.gain)}">${pct(c.gain)}</span></td></tr>`)
    .join('');
  return `<main class="wrap page">
  ${head}
  <p class="page-lede">Every call that closed in it, the misses beside the hits. On paper, with $${w.stake} in each.</p>
  <div class="proof rec-figs">
    <div><h3>Closed</h3><p class="figure">${w.closed}</p><p>${w.expired} of them ran out of time.</p></div>
    <div><h3>Hit target</h3><p class="figure">${w.hit}</p><p>${w.invalidated} broke their invalidation instead.</p></div>
    <div><h3>Paper result</h3><p class="figure">${usd(w.pnl)}</p><p>${pct(w.avg_return!)} a call, on average. No fees counted.</p></div>
  </div>
  <div class="chips big">${nav}</div>
  <h2 class="label mono rec-h">By action</h2>
  <div class="table-wrap"><table class="markets rec">${thead('Action')}<tbody>${sides}</tbody></table></div>
  <h2 class="label mono rec-h">By conviction</h2>
  <div class="table-wrap"><table class="markets rec">${thead('Conviction')}<tbody>${convs}</tbody></table></div>
  <h2 class="label mono rec-h">Every call, best to worst</h2>
  <div class="table-wrap"><table class="markets rec">
    <thead><tr><th>Call</th><th class="hide-s">Conviction</th><th>Result</th><th class="r">Return</th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
  <p class="note">A hit is counted at its target, an invalidation at its level, an expiry at the price then. Prices are checked every 15 minutes, so a level touched between two checks can be missed. Calls on tokens that left the watchlist are not here.</p>
</main>`;
}
