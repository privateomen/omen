// Seven days of stock perp funding on Lighter Robinhood, read from Stockpit
// (stockpit.pro, offered by Stockpit on 21 Dec 2026), shown under the stocks on
// /markets and on call pages.
//
// GET /api/v1/markets/{SYMBOL}/funding?hours=168, free, no key, read from
// api.rh.lighter.xyz. Funding says which side of the perp paid the other each
// hour: background for the reader only. Omen's scans never see it, and the page
// says so. The server reads it, so visitors' browsers never call Stockpit.

const API = 'https://stockpit.pro/api/v1/markets';
const HOURS = 168;
/** Funding settles hourly; visitors inside 15 minutes share one read. */
const KEEP_SEC = 900;
/** Older than this, the line is left out rather than shown stale. */
const MAX_AGE_SEC = 2 * 3600;
/** The watchlist stocks that have a perp on Lighter (WALLET has none). */
export const FUNDING_FOR = new Set(['NVDA', 'GOOGL', 'CRCL', 'TSLA', 'META', 'MSTR', 'PLTR', 'AMZN', 'AAPL']);

export type Funding = { hours: number; longs_paid_hours: number; avg_apr_pct: number; at: number; source: 'Stockpit'; url: string };

/** The 7-day summary from one Stockpit answer. Null when it is missing, odd, short or old. */
export function readFunding(d: unknown, nowSec: number): Funding | null {
  const o = d as { read_at?: unknown; summary?: { hours?: unknown; longs_paid_hours?: unknown; avg_apr_pct?: unknown } | null } | null;
  const s = o?.summary;
  const at = typeof o?.read_at === 'string' ? Math.floor(Date.parse(o.read_at) / 1000) : NaN;
  const hours = s?.hours, paid = s?.longs_paid_hours, apr = s?.avg_apr_pct;
  if (!s || !Number.isFinite(at) || typeof hours !== 'number' || typeof paid !== 'number' || typeof apr !== 'number') return null;
  if (hours < 24 || hours > HOURS || paid < 0 || paid > hours || !Number.isFinite(apr) || Math.abs(apr) > 1000) return null;
  if (nowSec - at > MAX_AGE_SEC || at - nowSec > 300) return null;
  return { hours, longs_paid_hours: paid, avg_apr_pct: Math.round(apr * 10) / 10, at, source: 'Stockpit', url: 'https://stockpit.pro' };
}

/** One stock's funding, from the edge cache when fresh. Null if Stockpit does not answer in 4 s. */
export async function funding(symbol: string, nowSec: number, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Funding | null> {
  if (!FUNDING_FOR.has(symbol)) return null;
  const key = new Request(`https://omenagent.com/_cache/stockpit-funding/${symbol}`);
  try {
    const hit = await caches.default.match(key);
    const body = hit ? await hit.json() : await fetch(`${API}/${symbol}/funding?hours=${HOURS}`, { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null));
    if (!hit && body) {
      const put = caches.default.put(key, new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${KEEP_SEC}` } }));
      if (ctx) ctx.waitUntil(put);
      else await put;
    }
    return readFunding(body, nowSec);
  } catch {
    return null;
  }
}

/** Every covered stock at once, keyed by symbol; missing ones are left out. */
export async function fundingAll(symbols: string[], nowSec: number): Promise<Map<string, Funding>> {
  const got = await Promise.all(symbols.filter((s) => FUNDING_FOR.has(s)).map(async (s) => [s, await funding(s, nowSec)] as const));
  return new Map(got.filter((x): x is readonly [string, Funding] => x[1] != null));
}

const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1);

/** The line on a call page. Empty when there is no figure. */
export function fundingLine(f: Funding | null | undefined): string {
  if (!f) return '';
  const days = Math.round(f.hours / 24);
  return `<p class="issuer-check mono"><span>${days}-day perp funding on Lighter, by <a href="${f.url}" rel="noopener">Stockpit</a></span><b>Longs paid shorts in ${f.longs_paid_hours} of ${f.hours} hours</b><span>average ${signed(f.avg_apr_pct)}% a year</span><span>Background only, not part of this call</span></p>`;
}
