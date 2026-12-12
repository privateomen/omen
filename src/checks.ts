// Outside checks feeding each scan (9 Dec 2026).
//
// Proof of Stock (proofofstock.com, free, no key): before each scan, all
// watchlist tokens are checked against the issuers' own lists in one
// verify_stock_tokens call. The result is shown on every call page and on
// /record, with the check time and the token's passport link. The terms agreed
// with Proof of Stock: unknown stays unknown and is never shown as verified.
// When their list cannot be read they answer with an error on purpose, and it
// is stored as unknown.
//
// Octio (octio.xyz, pilot key OCTIO_KEY): the token's DEX premium against
// Chainlink and Hyperliquid, and 24h mint/redeem flows, added to the scan
// briefing as context. The key is capped at 1.5 CREDIT a day (0.003 per call),
// so calls are counted per UTC day and stop at OCTIO_DAILY_CALLS.

export type Watchlist = Record<string, string>;
export type CheckStatus = 'listed' | 'not_listed' | 'impostor' | 'unknown';
export type TokenCheck = { symbol: string; token: string; at: number; status: CheckStatus; issuer: string | null; imitates: string | null; checked_at: string | null; passport: string; note: string | null };

const POS_MCP = 'https://proofofstock.com/mcp';
const passportOf = (addr: string) => `https://proofofstock.com/?chain=robinhood&address=${addr.toLowerCase()}`;

/** One verify_stock_tokens call for the whole list (≤50 addresses, ⌈n/10⌉ of the free 60 units a minute). Never throws: a failure is every token unknown. */
export async function verifyTokens(list: Watchlist, at: number): Promise<TokenCheck[]> {
  const entries = Object.entries(list).slice(0, 50);
  const unknown = (note: string): TokenCheck[] => entries.map(([symbol, token]) => ({ symbol, token, at, status: 'unknown', issuer: null, imitates: null, checked_at: null, passport: passportOf(token), note }));
  let body: any;
  try {
    const res = await fetch(POS_MCP, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'omenagent.com' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'verify_stock_tokens', arguments: { chain: 'robinhood', addresses: entries.map(([, t]) => t) } } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return unknown(`Proof of Stock answered ${res.status}`);
    body = await res.json();
  } catch (e) {
    return unknown(`Proof of Stock unreachable (${e instanceof Error ? e.name : 'error'})`);
  }
  const r = body?.result;
  if (!r || r.isError) return unknown(String(r?.content?.[0]?.text || body?.error?.message || 'no answer').slice(0, 300));
  const results: any[] = r.structuredContent?.results ?? [];
  const byAddr = new Map(results.map((x) => [String(x.address).toLowerCase(), x]));
  return entries.map(([symbol, token]) => {
    const x = byAddr.get(token.toLowerCase());
    if (!x) return { symbol, token, at, status: 'unknown', issuer: null, imitates: null, checked_at: null, passport: passportOf(token), note: 'missing from the answer' };
    // Always the address-bound page: the answer's own passport goes by ticker for listed tokens, which opens the issuer's token, not the address checked.
    const passport = passportOf(token);
    const checked_at = typeof x.checked_at === 'string' ? x.checked_at : null;
    if (x.listed === true) return { symbol, token, at, status: 'listed', issuer: x.issuer ?? null, imitates: null, checked_at, passport, note: null };
    if (x.impostor) return { symbol, token, at, status: 'impostor', issuer: null, imitates: x.impostor.imitates_symbol ?? null, checked_at, passport, note: null };
    // "Not listed" only counts against the lists that were read: when another issuer's list on this chain was not, it is unknown.
    const missing: string[] = Array.isArray(x.co_registries_unavailable) ? x.co_registries_unavailable : [];
    if (x.listed === false && !missing.length) return { symbol, token, at, status: 'not_listed', issuer: null, imitates: null, checked_at, passport, note: null };
    return { symbol, token, at, status: 'unknown', issuer: null, imitates: null, checked_at, passport, note: missing.length ? `not read: ${missing.join(', ')}` : 'no verdict' };
  });
}

/** Store a scan's checks. Never fails the scan. */
export async function saveChecks(db: D1Database, checks: TokenCheck[]): Promise<void> {
  if (!checks.length) return;
  await db
    .batch(checks.map((c) => db.prepare('INSERT INTO token_checks (at, symbol, token, status, issuer, imitates, checked_at, passport, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(c.at, c.symbol, c.token, c.status, c.issuer, c.imitates, c.checked_at, c.passport, c.note)))
    .catch((e) => console.error('[pos] save', e));
}

/** The check in force for a call made at `at`: the latest one before it, if under six hours old. Null for calls from before checks began. */
export async function checkFor(db: D1Database, symbol: string, at: number): Promise<TokenCheck | null> {
  return (
    (await db.prepare('SELECT * FROM token_checks WHERE symbol = ? AND at <= ? AND at > ? ORDER BY at DESC LIMIT 1').bind(symbol, at + 60, at - 6 * 3600).first<TokenCheck>().catch(() => null)) ?? null
  );
}

/** The latest check of each token, for /record. */
export async function latestChecks(db: D1Database, list: Watchlist): Promise<TokenCheck[]> {
  const symbols = Object.keys(list);
  if (!symbols.length) return [];
  const { results } = await db
    .prepare(`SELECT t.* FROM token_checks t JOIN (SELECT symbol, MAX(at) AS at FROM token_checks WHERE symbol IN (${symbols.map(() => '?').join(',')}) GROUP BY symbol) m ON t.symbol = m.symbol AND t.at = m.at`)
    .bind(...symbols)
    .all<TokenCheck>()
    .catch(() => ({ results: [] as TokenCheck[] }));
  const order = new Map(symbols.map((s, i) => [s, i]));
  return results.sort((a, b) => (order.get(a.symbol) ?? 0) - (order.get(b.symbol) ?? 0));
}

/** The line the scan briefing gets: only what is not plainly listed, so the model weighs it. */
export function checkLine(checks: TokenCheck[]): string {
  if (!checks.length) return '';
  const odd = checks.filter((c) => c.status !== 'listed');
  if (!odd.length) return `Issuer check (Proof of Stock, just now): every watchlist token is on its issuer's own list.`;
  const words = odd.map((c) => (c.status === 'impostor' ? `${c.symbol} IMITATES ${c.imitates ?? 'a listed token'}` : c.status === 'not_listed' ? `${c.symbol} is not on a stock issuer's list (not a tokenized share)` : `${c.symbol} unknown (the check could not decide)`));
  return `Issuer check (Proof of Stock, just now): the rest are on their issuer's list; ${words.join('; ')}.`;
}

// ---- Octio ----

const OCTIO = 'https://www.octio.xyz/v1/robinhood';
/** The tokens Octio's premium and flows cover. */
const OCTIO_SYMBOLS = new Set(['NVDA', 'TSLA', 'AAPL', 'GOOGL', 'MSFT', 'AMZN', 'META', 'AMD', 'COIN', 'MSTR', 'PLTR', 'MU']);
/** Under the pilot key's 1.5 CREDIT a day (500 calls at 0.003), with room to spare. */
export const OCTIO_DAILY_CALLS = 400;

type Counter = { take(n: number): Promise<number> };

async function octio(key: string, path: string): Promise<any | null> {
  try {
    const res = await fetch(`${OCTIO}/${path}`, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      console.warn(`[octio] ${path.split('?')[0]} ${res.status}`);
      return null;
    }
    const j = (await res.json()) as { data?: any };
    return j?.data ?? null;
  } catch {
    return null;
  }
}

const bps = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? `${n > 0 ? '+' : ''}${Math.round(n)} bps` : 'n/a');
const usd = (n: unknown) => {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  const a = Math.abs(n);
  const s = a >= 1e6 ? `$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `$${(a / 1e3).toFixed(1)}k` : `$${a.toFixed(0)}`;
  return `${n < 0 ? '-' : '+'}${s}`;
};

/**
 * Octio's premium for each covered token, and the 24h mint/redeem flows, as one
 * briefing paragraph. Empty when there is no key, the day's calls are used up,
 * or Octio answers nothing. Never throws.
 */
export async function octioLines(key: string | undefined, symbols: string[], counter: Counter, room = Infinity): Promise<string> {
  if (!key || room < 200) return '';
  const covered = symbols.filter((s) => OCTIO_SYMBOLS.has(s));
  if (!covered.length) return '';
  const want = covered.length + 1;
  const granted = await counter.take(want).catch(() => 0);
  if (granted < want) {
    console.warn(`[octio] daily cap reached, skipped`);
    return '';
  }
  const [flows, ...prem] = await Promise.all([
    octio(key, `flows?symbol=${covered.length === 1 ? covered[0] : 'all'}&window=24h`),
    ...covered.map((s) => octio(key, `premium?symbol=${s}&sizes_usd=1000`)),
  ]);
  const flowBy = new Map<string, any>(((flows?.tokens ?? []) as any[]).map((t) => [String(t.symbol).toUpperCase(), t]));
  const parts: string[] = [];
  covered.forEach((s, i) => {
    const p = prem[i];
    const f = flowBy.get(s);
    const bits: string[] = [];
    if (p && !p.partial) {
      bits.push(`vs Chainlink ${bps(p.premium?.vs_chainlink?.premium_bps)}, vs HL ${bps(p.premium?.vs_hyperliquid?.premium_bps)}`);
      const q = p.dex?.quotes?.[0];
      if (q?.buy?.slippage_bps != null) bits.push(`$1k slip ${Math.round(q.buy.slippage_bps)} bps`);
    }
    if (f && !flows?.partial) bits.push(`net mint ${usd(f.net?.usd)}${typeof f.net?.pct_of_supply === 'number' ? ` (${f.net.pct_of_supply.toFixed(2)}%)` : ''}`);
    if (bits.length) parts.push(`${s}: ${bits.join(', ')}`);
  });
  // Studio refuses a task over about 4,000 characters (invalid_task, 9 Dec 2026): only the tokens that fit in `room` go in.
  const head = 'Octio data (premium = token on Uniswap vs the stock; net mint = new tokens minus redeemed, 24h): ';
  const tail = '. Context, not a signal.';
  const kept: string[] = [];
  let len = head.length + tail.length;
  for (const p of parts) {
    if (len + p.length + 2 > room) break;
    kept.push(p);
    len += p.length + 2;
  }
  if (!kept.length) return '';
  return `${head}${kept.join('. ')}${tail}`;
}

/** One premium call, to see that the key works: "<HTTP status> <charged> <balance or error>", never the key. */
export async function octioKeyCheck(key: string): Promise<string> {
  try {
    const res = await fetch(`${OCTIO}/premium?symbol=NVDA&sizes_usd=1000`, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    const j = (await res.json().catch(() => ({}))) as any;
    const m = j?.meta ?? {};
    return `${res.status} charged=${m.charged ?? '?'} balance=${m.balance ?? '?'} premium_bps=${j?.data?.premium?.vs_chainlink?.premium_bps ?? '?'} ${res.ok ? '' : String(j?.error?.code ?? j?.error ?? '').slice(0, 80)}`.trim();
  } catch (e) {
    return `unreachable ${e instanceof Error ? e.name : ''}`;
  }
}
