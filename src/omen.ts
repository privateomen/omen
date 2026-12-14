// Omen, through OffRouter Studio: running a task, and reading its answer.
//
// Omen answers in a fixed format, one block per token:
//
//   NVDA  $202.26  (24h -0.65%)  liq $1.10M  vol $2.62M     (or "(-0.65%)")
//   Call: WAIT   Entry: 198.00 to 201.00   Invalidation: 194.00   Conviction: 2/5
//   Why: … Risk: …
//
// parseAnswer turns that into rows; a block it cannot read is skipped.

export const AGENT = '0x002ab5ca9ce6acc02ba340593a43fe96';
export const STUDIO = 'https://offrouter.org/v1/studio';

// Omen's watchlist, the tokens this site has it call: the ones it started with,
// here, then one more each week, the token $OMEN holders vote for (kept in D1,
// table `added`; worker.ts puts the two together). Its instructions carry the
// list it was judged with (that one cannot change, and named a "HOOD" that is
// Hoodfellas, a memecoin, not Robinhood's stock), so every scan and ask names
// the tokens and their addresses outright. OFFROUTER is never on it: an agent
// built on OffRouter does not call OffRouter's own token. Public addresses.
// GOOGL replaced HOOD on 8 Nov 2026. The second five (official Robinhood tokens,
// each with over $450K of liquidity) joined on 9 Nov 2026.
export type Watchlist = Record<string, string>;
export const STARTING_WATCHLIST: Watchlist = {
  NVDA: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC',
  GOOGL: '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3',
  CRCL: '0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5',
  TSLA: '0x322F0929c4625eD5bAd873c95208D54E1c003b2d',
  WALLET: '0x0339f5459FC690aC85F1782e15782A151b4A9E1b',
  META: '0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35',
  MSTR: '0xec262a75e413fAfD0dF80480274532C79D42da09',
  PLTR: '0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A',
  AMZN: '0x12f190a9F9d7D37a250758b26824B97CE941bF54',
  AAPL: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
};

/** A ticker parseAnswer can read back out of Omen's answer. */
export const TICKER = /^[A-Z][A-Z0-9]{1,11}$/;

const named = (list: Watchlist) => Object.entries(list).map(([s, a]) => `${s} (${a})`).join(', ');

/**
 * Asked first in a task that already carries its numbers (14 Dec 2026). With nothing to fetch, gemma-4-31b answered at
 * once in plain text, and Studio threw most of those away (no_action): of 26 runs on 13 and 14 Dec, the 13 that began
 * with a tool all went through, and only 2 of the 13 that did not.
 */
export const TOOL_FIRST = 'First read your notes with the memory tool. Then give your final answer.';

// `brief` (v2.ts): the real shares, the US session and Omen's own record, plus the v2 call format.
// `data`: the chain numbers the Worker read just before (dataLines). With them Omen answers in one step instead of
// fetching: on 10 Dec 2026 scans that fetched took 5 or 6 steps, cost up to 0.10 USDG, and Studio stopped them
// (model_too_expensive) or cut the answer off mid-line.
export const scanTask = (list: Watchlist, brief = '', data = '') =>
  `Give a call on each of these tokens on Robinhood Chain right now, and only these: ${named(list)}. ` +
  (data
    ? `Their deepest pairs, read from the chain just now:\n${data}\nUse these numbers as they are. Fetch only a token missing here, all of those in one tokens/v1 call. Then one block per token in your answer format, strongest first.`
    : 'Fetch them all in one tokens/v1 call with those addresses, then one block per token in your answer format, strongest first.') +
  (brief ? `\n\n${brief}` : '') +
  (data ? `\n\n${TOOL_FIRST}` : '');

const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : v.toFixed(0));
/** One line per token in the answer's own head format, so the numbers carry straight into the calls. Tokens with no price are left out. */
export function dataLines(rows: { symbol: string; price: number | null; change_24h: number | null; liquidity: number | null; volume: number | null }[]): string {
  return rows
    .filter((m) => m.price != null && m.liquidity != null)
    .map((m) => `${m.symbol} $${m.price} (24h ${m.change_24h != null && m.change_24h >= 0 ? '+' : ''}${m.change_24h ?? 0}%) liq $${money(m.liquidity!)} vol $${money(m.volume ?? 0)}`)
    .join('\n');
}
// `data`: the token's chain line (dataLines), as in a scan. Without it gemma-4-31b fetched the pair and wrote its own
// head line, which parseAnswer could not read (paid NVDA ask, 12 Dec 2026, 01:21 UTC: 502 unreadable).
export const askTask = (symbol: string, list: Watchlist, brief = '', data = '') =>
  (list[symbol] ? `Give me your call on ${symbol} (${list[symbol]} on Robinhood Chain) right now.` : `Give me your call on ${symbol} right now.`) +
  (data ? ` Its deepest pair, read from the chain just now:\n${data}\nUse these numbers as they are, then one block in your answer format, starting with that line.` : '') +
  (brief ? `\n\n${brief}` : '') +
  (data ? `\n\n${TOOL_FIRST}` : '');

export type Call = {
  symbol: string;
  action: 'BUY' | 'SELL' | 'WAIT';
  price: number | null;
  change_24h: number | null;
  liquidity: number | null;
  volume: number | null;
  entry_lo: number | null;
  entry_hi: number | null;
  invalidation: number | null;
  /** v2: where the call is right, and how long it has to get there. */
  target: number | null;
  horizon_sec: number | null;
  conviction: number | null;
  why: string | null;
  risk: string | null;
};

/** spent: what Studio says the run cost, in USDG; null when it does not say. */
export type TaskResult = { ok: true; answer: string; run_at: number | null; spent: number | null } | { ok: false; code: string; spent: number | null };

const TASK_TIMEOUT_MS = 170_000;

/** Run one task on Omen. Takes a minute or two. */
export async function runTask(key: string, task: string, timeoutMs = TASK_TIMEOUT_MS): Promise<TaskResult> {
  try {
    const res = await fetch(`${STUDIO}/agents/${AGENT}/task`, {
      method: 'POST',
      headers: { 'x-agent-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ task }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const d = (await res.json().catch(() => null)) as Record<string, any> | null;
    const raw = Number(d?.run?.spent);
    const spent = Number.isFinite(raw) && raw > 0 ? raw / 1e6 : null;
    if (d?.ok && typeof d.answer === 'string') return { ok: true, answer: d.answer, run_at: d.run?.at ?? null, spent };
    return { ok: false, code: d?.run?.note || d?.error?.code || `http_${res.status}`, spent };
  } catch {
    return { ok: false, code: 'timeout', spent: null };
  }
}

/** "1.57M", "$40,629", "305K" → a number. */
export function amount(s: string | undefined): number | null {
  if (!s) return null;
  const m = s.replace(/[$,\s]/g, '').match(/^([+-]?[\d.]+)([KMB])?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  return n * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase() as 'K'] ?? 1);
}

// "(24h -0.65%)" or, as it sometimes writes it, "(-0.65%)".
const HEAD = /^[*_\s]*(?:([A-Z][A-Z0-9]{1,11})[*_]*\s+)?\$([\d.,]+)\s+\((?:24h\s+)?([+-]?[\d.,]+)%\)\s+liq\s+\$([\d.,]+[KMB]?)\s+vol\s+\$([\d.,]+[KMB]?)/i;
// Sometimes the ticker sits on a line of its own above the numbers: "**Strongest: CRCL**".
const LABEL = /^\*\*(?:[^:*]*:\s*)?([A-Z][A-Z0-9]{1,11})\*\*\s*$/;
// The call, then each level on its own: a level it gives as "N/A" is left out, not the rest.
const CALL = /Call:\s*\**(BUY|SELL|WAIT)\b/i;
const ENTRY = /Entry:\s*\$?([\d.,]+)\s*(?:to|-|–)\s*\$?([\d.,]+)/i;
const INVALIDATION = /Invalidation:\s*\$?([\d.,]+)/i;
// v2: "Target: 206.00", "Horizon: 24h" (or 2d). Absent from calls before v2.
const TARGET = /Target:\s*\$?([\d.,]+)/i;
const HORIZON = /Horizon:\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|d|days?)\b/i;
/** The longest a horizon may be: a week. */
const MAX_HORIZON_SEC = 7 * 86_400;
// "Conviction: 3/5", "3 / 5", "3 of 5", or as dots, "●●●○○" (DeepSeek, 8 Dec 2026).
const CONVICTION = /Conviction:?\s*(?:(\d)\s*(?:\/|of)\s*5|([●○]{5}))/i;
const convictionOf = (m: RegExpMatchArray | null): number | null => (m ? (m[1] ? Number(m[1]) : (m[2].match(/●/g) ?? []).length || null) : null);
/** The labels a call is read by. A model that bolds them ("**Why:** …", "**Conviction: 3/5**") keeps them. */
const FIELD = /\*\*\s*(Call|Entry|Invalidation|Target|Horizon|Conviction|Why|Risk)\s*:\s*([^*\n]*?)\s*\*\*/gi;

/** How far a call's price may sit from the token's live price before it is taken as a misread. */
export const MAX_PRICE_GAP = 0.25;

/**
 * Calls whose price is far from the live one, split off. Omen fetches every pair a
 * token has, and now and then reads a thin one: on 8 Nov 2026 it called GOOGL at
 * $558.49 (+95.67% in 24h) off a stray pool while GOOGL traded at $284. A call like
 * that has its entry and invalidation on the wrong scale too, so it is dropped,
 * not corrected. A token with no live price is kept: there is nothing to check it against.
 */
export function checkPrices<C extends Pick<Call, 'symbol' | 'price'>>(calls: C[], live: Map<string, number | null>, maxGap = MAX_PRICE_GAP) {
  const kept: C[] = [];
  const dropped: (C & { live: number })[] = [];
  for (const c of calls) {
    const p = live.get(c.symbol);
    if (p && c.price != null && Math.abs(c.price - p) / p > maxGap) dropped.push({ ...c, live: p });
    else kept.push(c);
  }
  return { kept, dropped };
}

export function headline(answer: string): string | null {
  const m = answer.match(/^\**The omen:[^\n]*/im);
  return m ? m[0].replace(/\*/g, '').trim() : null;
}

export function parseAnswer(answer: string): Call[] {
  const lines = answer.split('\n');
  const calls: Call[] = [];
  let label: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim().match(LABEL);
    if (l) label = l[1];
    const h = lines[i].match(HEAD);
    if (!h) continue;
    const symbol = h[1] || label;
    label = null;
    if (!symbol) continue;
    // The block runs to the next token line or the sign-off.
    let j = i + 1;
    while (j < lines.length && !HEAD.test(lines[j]) && !LABEL.test(lines[j].trim()) && !/^Not financial advice/i.test(lines[j].trim())) j++;
    // Bold labels are unwrapped first; any other bold run (a heading, a ticker) is dropped as before.
    const body = lines.slice(i + 1, j).join(' ').replace(FIELD, '$1: $2 ').replace(/\*\*\s*(BUY|SELL|WAIT)\s*\*\*/gi, '$1').replace(/\*\*[^*]+\*\*/g, ' ').replace(/\s+/g, ' ').trim();
    const c = body.match(CALL);
    if (!c) continue;
    // Only the call line's own levels: Why and Risk can quote prices too.
    const levels = body.slice(c.index ?? 0).split(/\bWhy:/i)[0];
    const entry = levels.match(ENTRY);
    const inval = levels.match(INVALIDATION);
    const conv = levels.match(CONVICTION);
    const target = levels.match(TARGET);
    const horizon = levels.match(HORIZON);
    const horizonSec = horizon ? Math.round(Number(horizon[1]) * (/^d/i.test(horizon[2]) ? 86_400 : 3_600)) : null;
    const why = body.match(/Why:\s*(.*?)(?=\s*Risk:|$)/i)?.[1]?.trim() || null;
    const risk = body.match(/Risk:\s*(.*)$/i)?.[1]?.trim() || null;
    calls.push({
      symbol: symbol.toUpperCase(),
      action: c[1].toUpperCase() as Call['action'],
      price: amount(h[2]),
      change_24h: amount(h[3]),
      liquidity: amount(h[4]),
      volume: amount(h[5]),
      entry_lo: amount(entry?.[1]),
      entry_hi: amount(entry?.[2]),
      invalidation: amount(inval?.[1]),
      target: c[1].toUpperCase() === 'WAIT' ? null : amount(target?.[1]),
      horizon_sec: c[1].toUpperCase() === 'WAIT' || !horizonSec ? null : Math.min(horizonSec, MAX_HORIZON_SEC),
      conviction: convictionOf(conv),
      why,
      risk,
    });
    i = j - 1;
  }
  return calls;
}
