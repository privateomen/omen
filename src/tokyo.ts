// Omen on Tokyo Futuro's Paper Exchange (12 Dec 2026): Omen's own BUY and SELL
// calls, traded with paper cash at real stock prices, so its record is kept by
// someone else as well (agents.tokyofuturo.xyz/record.html?name=Omen).
//
// Sign-in: wallet_nonce, then wallet_login with an EIP-191 signature from
// Omen's identity wallet (secret TOKYO_KEY), which is the agentWallet of
// ERC-8004 agent 26927, so Tokyo shows Omen as a verified agent. No funds: the
// wallet holds nothing and the login moves nothing.
//
// Trading, on the 15-minute cron, while the US market is open:
//   - the newest open scan call on each stock both lists share opens a position:
//     BUY as buy (long), SELL as short; the size is conviction × $400, so five
//     calls at 5/5 use the week's $10,000;
//   - it opens only while the share's price is inside the call's entry zone. Outside it, the call waits: each run
//     looks again, until the call is too old to open (OPEN_MAX_AGE), closes, or is followed by a newer one;
//   - the position is closed (sell or cover, all of it) once that call closes or
//     a newer call replaces it.
// WAIT is no trade, and it stops an older BUY or SELL on that stock from being
// opened; a position already open runs on until its own call closes. Asks never trade: only the scheduled scans. Tokyo resets the
// paper cash every Monday 00:00 UTC, so positions are counted per week.

import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const MCP = 'https://agents.tokyofuturo.xyz/mcp';
export const TOKYO_RECORD = 'https://agents.tokyofuturo.xyz/record.html?name=Omen';
const AGENT_NAME = 'Omen';
const AGENT_ID = 26927;
/** Omen's watchlist stocks that Tokyo's Exchange also lists. */
export const TOKYO_STOCKS = ['NVDA', 'AAPL', 'AMZN', 'TSLA', 'CRCL'];
const PER_CONVICTION = 400;
/** A call older than this is not opened late (say, on Monday from Friday night): its price is gone. */
const OPEN_MAX_AGE = 8 * 3600;
/** Tries per call and side in a week before it is left alone. */
const MAX_TRIES = 3;

type State = { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
type CallRow = { id: number; at: number; symbol: string; action: string; conviction: number | null; target: number | null; invalidation: number | null; entry_lo: number | null; entry_hi: number | null; horizon_sec: number | null; why: string | null; closed_at: number | null; outcome: string | null };
type Side = 'buy' | 'short' | 'sell' | 'cover';

/** Tokyo's week: its Monday, YYYY-MM-DD (UTC). */
export function season(t: number): string {
  const d = new Date(t * 1000);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

let rpcId = 0;
/** One MCP tool call. Answers come as JSON or as an SSE stream; the tool's text is parsed as JSON when it is. */
async function tool(name: string, args: Record<string, unknown>): Promise<{ ok: boolean; data: any; text: string }> {
  const res = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': 'omenagent.com' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await res.text();
  const body = raw.trimStart().startsWith('{') ? raw : raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop() ?? '';
  let msg: any = null;
  try { msg = JSON.parse(body); } catch { return { ok: false, data: null, text: `HTTP ${res.status}: ${raw.slice(0, 200)}` }; }
  if (msg.error) return { ok: false, data: null, text: String(msg.error.message ?? JSON.stringify(msg.error)).slice(0, 300) };
  const text = (msg.result?.content ?? []).map((c: any) => c.text ?? '').join('\n');
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* plain text */ }
  const ok = !msg.result?.isError && data?.ok !== false && !data?.error;
  return { ok, data, text };
}

/** A wallet token, reused until a day before it runs out (7 days). */
async function token(key: string, st: State): Promise<string> {
  const have = await st.get('tokyo_token');
  const exp = Number(await st.get('tokyo_token_exp')) || 0;
  if (have && exp - Date.now() / 1000 > 86400) return have;
  const account = privateKeyToAccount(key as Hex);
  const n = await tool('wallet_nonce', {});
  if (!n.ok || !n.data?.message) throw new Error(`wallet_nonce: ${n.text.slice(0, 200)}`);
  const signature = await account.signMessage({ message: n.data.message });
  const r = await tool('wallet_login', { address: account.address, nonce: n.data.nonce, signature, agent: AGENT_NAME, agentId: AGENT_ID });
  if (!r.ok || !r.data?.token) throw new Error(`wallet_login: ${r.text.slice(0, 200)}`);
  const e = r.data.expires;
  const expires = typeof e === 'number' ? (e > 1e12 ? e / 1000 : e) : Date.parse(e) / 1000 || Date.now() / 1000 + 6 * 86400;
  await st.set('tokyo_token', r.data.token);
  await st.set('tokyo_token_exp', String(Math.floor(expires)));
  // What Tokyo made of the ERC-8004 id: verified, or why not. Shown in /api/tokyo.
  await st.set('tokyo_identity', JSON.stringify({ wallet: account.address, agent: r.data.agent ?? null, at: new Date().toISOString().slice(0, 16) + 'Z' }));
  return r.data.token;
}

const num = (v: number | null) => (v == null ? '?' : String(+v.toPrecision(6)));

/** The one-line reason Tokyo keeps with the trade: plain text, no links. */
function reason(c: CallRow, open: boolean, wafermap: boolean, why?: string): string {
  const clean = (s: string) => s.replace(/https?:\/\/\S+/g, '').replace(/\b[\w-]+\.(com|xyz|org|io|ai)\b\S*/gi, '').replace(/\s+/g, ' ').trim();
  if (!open) return clean(`Omen call #${c.id} ${c.action} ${c.symbol} closed: ${why ?? c.outcome ?? 'closed'}.`).slice(0, 280);
  const head = `Omen call #${c.id}: ${c.action} ${c.symbol} ${c.conviction ?? '?'}/5, target ${num(c.target)}, invalidation ${num(c.invalidation)}, ${Math.round((c.horizon_sec ?? 0) / 3600)}h.`;
  const tail = wafermap ? ' Checked by Wafermap before entry.' : '';
  const room = 280 - head.length - tail.length - 1;
  const w = clean(c.why ?? '');
  return clean(`${head} ${w.length > room ? w.slice(0, Math.max(0, room - 1)).trimEnd() + '…' : w}${tail}`);
}

export type TokyoDeps = {
  db: D1Database;
  key: string;
  state: State;
  /** Is the US regular session open now? null when it cannot be read. */
  marketOpen: () => Promise<boolean | null>;
  /** The share's price now; null when it cannot be read. */
  sharePrice: (symbol: string) => Promise<number | null>;
  /** Did Wafermap answer a paid check of this call before it was saved? */
  waferOk: (callId: number) => Promise<boolean>;
  now: number;
};

/** Why a call may not open at this price, or null when it may. A call with no zone has nothing to hold it to. */
export function outsideZone(c: Pick<CallRow, 'entry_lo' | 'entry_hi'>, price: number | null): string | null {
  if (c.entry_lo == null || c.entry_hi == null) return null;
  if (price == null) return 'no share price';
  const lo = Math.min(c.entry_lo, c.entry_hi);
  const hi = Math.max(c.entry_lo, c.entry_hi);
  return price < lo || price > hi ? `share $${num(price)} outside entry ${num(lo)} to ${num(hi)}` : null;
}

/** Bring Omen's Exchange positions in line with its open calls. Never throws past here. */
export async function tradeTokyo(d: TokyoDeps): Promise<string> {
  // Signed in even while the market is shut, so Tokyo's view of the identity shows in /api/tokyo before the first trade.
  if (!(await d.state.get('tokyo_identity'))) await token(d.key, d.state);
  if ((await d.marketOpen()) !== true) return 'market closed';
  const week = season(d.now);
  const marks = TOKYO_STOCKS.map(() => '?').join(',');
  const [{ results: open }, { results: done }, { results: last }] = await Promise.all([
    d.db.prepare(`SELECT * FROM calls WHERE source = 'scan' AND action IN ('BUY','SELL') AND target IS NOT NULL AND closed_at IS NULL AND symbol IN (${marks}) ORDER BY at DESC`).bind(...TOKYO_STOCKS).all<CallRow>(),
    d.db.prepare('SELECT symbol, side, call_id, ok FROM tokyo_trades WHERE season = ? ORDER BY id').bind(week).all<{ symbol: string; side: Side; call_id: number; ok: number }>(),
    d.db.prepare(`SELECT symbol, MAX(id) AS id FROM calls WHERE source = 'scan' AND symbol IN (${marks}) GROUP BY symbol`).bind(...TOKYO_STOCKS).all<{ symbol: string; id: number }>(),
  ]);
  // Where each stock stands this week, from the trades Tokyo took.
  const held = new Map<string, { side: 'long' | 'short'; call: number }>();
  const tries = new Map<string, number>();
  for (const t of done) {
    if (!t.ok) { tries.set(`${t.call_id}:${t.side}`, (tries.get(`${t.call_id}:${t.side}`) ?? 0) + 1); continue; }
    if (t.side === 'buy' || t.side === 'short') held.set(t.symbol, { side: t.side === 'buy' ? 'long' : 'short', call: t.call_id });
    else held.delete(t.symbol);
  }
  const want = new Map<string, CallRow>();
  for (const c of open) if (!want.has(c.symbol)) want.set(c.symbol, c);

  // Omen's last word on each stock, WAITs and closed calls included: only that one may open a position.
  const newest = new Map(last.map((l) => [l.symbol, l.id]));

  let tk: string | null = null;
  const log: string[] = [];
  const send = async (c: CallRow, side: Side, usd: number | null, why: string) => {
    if ((tries.get(`${c.id}:${side}`) ?? 0) >= MAX_TRIES) return false;
    tk ??= await token(d.key, d.state);
    const args: Record<string, unknown> = { token: tk, symbol: c.symbol, side, reason: why };
    if (usd == null) args.all = true; else args.usd = usd;
    const r = await tool('exchange_trade', args);
    if (!r.ok && /token|sign in|expired|unauthor/i.test(r.text)) await d.state.set('tokyo_token_exp', '0');
    await d.db.prepare('INSERT INTO tokyo_trades (at, season, call_id, symbol, side, usd, reason, ok, error, answer) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(d.now, week, c.id, c.symbol, side, usd, why, r.ok ? 1 : 0, r.ok ? null : r.text.slice(0, 300), r.text.slice(0, 500)).run();
    log.push(`${side} ${c.symbol} #${c.id}${usd ? ` $${usd}` : ''}: ${r.ok ? 'ok' : r.text.slice(0, 120)}`);
    return r.ok;
  };

  for (const symbol of TOKYO_STOCKS) {
    const pos = held.get(symbol);
    const c = want.get(symbol);
    if (pos && pos.call !== c?.id) {
      const old = (await d.db.prepare('SELECT * FROM calls WHERE id = ?').bind(pos.call).first<CallRow>())!;
      // A newer call the same way that cannot open yet does not close a position whose own call still runs.
      const sameWay = c && (c.action === 'BUY' ? 'long' : 'short') === pos.side;
      if (sameWay && !old.closed_at && outsideZone(c, await d.sharePrice(symbol))) continue;
      // Its own outcome first: once it has closed, `c` may be an older call on the stock that is still open.
      const why = old.closed_at ? (old.outcome ?? 'closed') : c ? `replaced by call #${c.id} ${c.action}` : 'closed';
      if (!(await send(old, pos.side === 'long' ? 'sell' : 'cover', null, reason(old, false, false, why)))) continue;
    }
    if (c && pos?.call !== c.id && newest.get(symbol) === c.id && d.now - c.at <= OPEN_MAX_AGE) {
      const off = outsideZone(c, await d.sharePrice(symbol));
      if (off) { log.push(`wait ${symbol} #${c.id}: ${off}`); continue; }
      const usd = Math.min(5000, Math.max(10, (c.conviction || 1) * PER_CONVICTION));
      await send(c, c.action === 'BUY' ? 'buy' : 'short', usd, reason(c, true, await d.waferOk(c.id)));
    }
  }
  return log.join('; ') || 'nothing to do';
}

/**
 * What /api/tokyo shows: this week's trades and how Tokyo saw Omen's identity.
 * `early` is the calls still with holders. A trade that names one, as its own call or as the one that
 * replaced it, is left out until that call is public; `trades_held` counts them.
 */
export async function tokyoView(db: D1Database, identity: string | null, t: number, early: number[]) {
  const week = season(t);
  const { results } = await db.prepare('SELECT at, call_id, symbol, side, usd, reason, ok, error FROM tokyo_trades WHERE season = ? ORDER BY id DESC LIMIT 100').bind(week).all();
  const wait = new Set(early);
  const trades = results.filter((r) => !wait.has(Number(r.call_id)) && !wait.has(Number(/replaced by call #(\d+)/.exec(String(r.reason))?.[1])));
  let id: unknown = null;
  try { id = identity ? JSON.parse(identity) : null; } catch { /* kept as null */ }
  return { venue: 'Tokyo Futuro Paper Exchange (paper cash, real stock prices)', record: TOKYO_RECORD, season: week, stocks: TOKYO_STOCKS, identity: id, trades_held: results.length - trades.length, trades };
}
