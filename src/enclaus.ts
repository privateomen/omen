// Enclaus contract check of the non-stock tokens on the watchlist (11 Dec 2026).
//
// Enclaus (enclaus.dev, @EnclausPrivate) runs Kestrel: it deploys a token's
// verified source on a fresh chain and tries candidate exploits against it.
// Omen has a partner key (secret ENCLAUS_KEY) good for 200 checks a UTC day,
// apart from the public limit. Only tokens Proof of Stock does not list as a
// stock token are checked; stock tokens already get Proof of Stock and Wafermap.
//
// Enclaus's terms, kept here and in share.ts / app.js:
//   - the result is a contract check in its own box, not part of the call, so it
//     is never put in the scan's briefing;
//   - "none found" is never shown as safe: "No exploit found by Enclaus", with
//     their own "not an audit" line;
//   - Kestrel covers verified contracts with one source file plus OpenZeppelin;
//     anything else comes back as could-not-check and is shown as exactly that;
//   - the limits field they return is shown next to the result.
//
// A token's result is kept for a day (a contract does not change), checks run on
// the grading cron, never inside a scan, and a failed check blocks nothing.

import type { TokenCheck } from './checks';

const KESTREL = 'https://kestrel.enclaus.dev/v1/scan-address/';
/** Re-check a token at most once a day; a network failure is retried after an hour. */
const FRESH_SEC = 24 * 3600;
const RETRY_SEC = 3600;
/** Our own ceiling under the partner key's 200 a day. */
export const ENCLAUS_DAILY_CHECKS = 150;

export type EnclausStatus = 'none-found' | 'exploit-found' | 'could-not-check' | 'error';
export type EnclausCheck = {
  at: number;
  symbol: string;
  token: string;
  status: EnclausStatus;
  /** Their summary, or why it could not check. */
  summary: string | null;
  contract: string | null;
  tried: number | null;
  /** The limits they return (remaining partner quota), as JSON text. */
  limits: string | null;
  error: string | null;
};

/** The limits Enclaus returns with a partner scan: a `limits`/`quota` field, else the rate headers. */
function limitsOf(body: any, headers: Headers): string | null {
  const field = body?.limits ?? body?.quota ?? body?.partner ?? body?.usage ?? null;
  if (field && typeof field === 'object') return JSON.stringify(field).slice(0, 400);
  const h: Record<string, string> = {};
  headers.forEach((v, k) => {
    if (/ratelimit|quota|remaining|limit/i.test(k)) h[k] = v;
  });
  return Object.keys(h).length ? JSON.stringify(h).slice(0, 400) : null;
}

/** One Kestrel scan of `token`. Never throws. */
export async function scanContract(key: string, symbol: string, token: string, at: number): Promise<EnclausCheck> {
  const base = { at, symbol, token, summary: null, contract: null, tried: null, limits: null, error: null };
  let res: Response;
  try {
    res = await fetch(KESTREL + token.toLowerCase(), { headers: { 'x-partner-key': key, accept: 'application/json', 'user-agent': 'omenagent.com' }, signal: AbortSignal.timeout(120_000) });
  } catch (e) {
    return { ...base, status: 'error', error: `unreachable (${e instanceof Error ? e.name : 'error'})` };
  }
  const body = (await res.json().catch(() => null)) as any;
  const limits = limitsOf(body, res.headers);
  if (res.ok && body && typeof body.found === 'boolean') {
    return {
      ...base,
      status: body.found ? 'exploit-found' : 'none-found',
      summary: typeof body.summary === 'string' ? body.summary.slice(0, 1200) : null,
      contract: typeof body.contractName === 'string' ? body.contractName : null,
      tried: typeof body.tried === 'number' ? body.tried : null,
      limits,
    };
  }
  // 4xx with a reason (not verified, Yul, several source files): Kestrel cannot check this contract.
  if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403 && res.status !== 429 && body?.error) {
    return { ...base, status: 'could-not-check', summary: String(body.error).slice(0, 300), limits, error: body.kind ?? null };
  }
  return { ...base, status: 'error', limits, error: `${res.status} ${String(body?.error ?? '').slice(0, 200)}`.trim() };
}

/**
 * Check the non-stock tokens whose last result is stale. `issuer` is the latest
 * Proof of Stock check of each token. Returns how many scans ran.
 */
export async function refreshContracts(db: D1Database, key: string | undefined, issuer: TokenCheck[], now: number, take: (n: number) => Promise<boolean>): Promise<number> {
  if (!key) return 0;
  const nonStock = issuer.filter((c) => c.status !== 'listed' && c.status !== 'unknown');
  let ran = 0;
  for (const c of nonStock) {
    const last = await db
      .prepare('SELECT at, status FROM enclaus_checks WHERE token = ? ORDER BY at DESC LIMIT 1')
      .bind(c.token.toLowerCase())
      .first<{ at: number; status: string }>()
      .catch(() => null);
    if (last && now - last.at < (last.status === 'error' ? RETRY_SEC : FRESH_SEC)) continue;
    if (!(await take(1))) break;
    const r = await scanContract(key, c.symbol, c.token, now);
    if (r.status === 'error') console.error(`[enclaus] ${c.symbol} ${r.error}`);
    await db
      .prepare('INSERT INTO enclaus_checks (at, symbol, token, status, summary, contract, tried, limits, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(r.at, r.symbol, r.token.toLowerCase(), r.status, r.summary, r.contract, r.tried, r.limits, r.error)
      .run()
      .catch((e) => console.error('[enclaus] save', e));
    ran++;
    // Their 429 or an empty quota: stop for now.
    if (r.status === 'error' && /^429/.test(r.error ?? '')) break;
  }
  return ran;
}

/** One partner scan of a contract Kestrel can read, to see the key and what comes back: status, body fields, headers. Never the key. */
export async function enclausKeyCheck(key: string, token: string): Promise<string> {
  try {
    const res = await fetch(KESTREL + token.toLowerCase(), { headers: { 'x-partner-key': key, accept: 'application/json' }, signal: AbortSignal.timeout(120_000) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const heads: string[] = [];
    res.headers.forEach((v, k) => { if (!/^(cf-|report-to|nel|server|date|alt-svc|content-|access-control|cache-control)/i.test(k)) heads.push(`${k}=${v.slice(0, 80)}`); });
    const small = Object.fromEntries(Object.entries(body).filter(([k]) => !['summary', 'notes', 'functionsSeen', 'conditionsChecked'].includes(k)));
    return `${res.status} body=${JSON.stringify(small).slice(0, 900)} headers=${heads.join(' ').slice(0, 400)}`;
  } catch (e) {
    return `unreachable ${e instanceof Error ? e.name : ''}`;
  }
}

/** The result in force for a call made at `at` on `symbol`: the latest one before it (a minute's slack), under two days old. A network error is not a result. */
export async function contractCheckFor(db: D1Database, symbol: string, at: number): Promise<EnclausCheck | null> {
  return (
    (await db
      .prepare(`SELECT * FROM enclaus_checks WHERE symbol = ? AND status != 'error' AND at <= ? AND at > ? ORDER BY at DESC LIMIT 1`)
      .bind(symbol, at + 60, at - 2 * 86400)
      .first<EnclausCheck>()
      .catch(() => null)) ?? null
  );
}

/** The latest result per token, for /record. */
export async function latestContractChecks(db: D1Database): Promise<EnclausCheck[]> {
  const { results } = await db
    .prepare(`SELECT e.* FROM enclaus_checks e JOIN (SELECT token, MAX(at) AS at FROM enclaus_checks WHERE status != 'error' GROUP BY token) m ON e.token = m.token AND e.at = m.at WHERE e.at > ? ORDER BY e.symbol`)
    .bind(Math.floor(Date.now() / 1000) - 7 * 86400)
    .all<EnclausCheck>()
    .catch(() => ({ results: [] as EnclausCheck[] }));
  return results;
}
