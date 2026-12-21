// What an NVIDIA H100 rents for, by the FLOPX index (flopx.xyz, 18 Dec 2026),
// shown next to NVDA on /markets and on NVDA call pages.
//
// GET /v1/index, free, no key, one median price per GPU-hour every 5 minutes,
// with the offers behind it public and the hash of each run on Robinhood Chain.
// It is background for the reader only. Omen's scans never see it, and the page
// says so: a GPU price is a fact with a source, not a reason to buy or sell.
// The server reads it, so visitors' browsers never call FLOPX.

const API = 'https://flopx.xyz/v1/index';
const GPU = 'H100_SXM';
/** The index moves every 5 minutes; visitors inside that time share one read. */
const KEEP_SEC = 300;
/** Older than this, the line is left out rather than shown stale. */
const MAX_AGE_SEC = 2 * 3600;
/** The tokens whose pages carry the line. */
export const COMPUTE_FOR = new Set(['NVDA']);

export type Compute = { gpu: string; usd_hr: number; at: number; source: 'FLOPX'; url: string };

/** One GPU's figure from a /v1/index answer. Null when it is missing, odd or old. */
export function readIndex(d: unknown, nowSec: number): Compute | null {
  const o = d as { updatedAt?: unknown; gpus?: { gpu?: unknown; label?: unknown; index?: unknown }[] } | null;
  const g = Array.isArray(o?.gpus) ? o!.gpus!.find((x) => x?.gpu === GPU) : null;
  const at = typeof o?.updatedAt === 'string' ? Math.floor(Date.parse(o.updatedAt) / 1000) : NaN;
  const usd = typeof g?.index === 'number' ? g.index : NaN;
  if (!g || !Number.isFinite(at) || !(usd > 0.05 && usd < 100)) return null;
  if (nowSec - at > MAX_AGE_SEC || at - nowSec > 300) return null;
  return { gpu: typeof g.label === 'string' ? g.label : 'H100 SXM', usd_hr: Math.round(usd * 100) / 100, at, source: 'FLOPX', url: 'https://flopx.xyz' };
}

/** The H100 figure, from the edge cache when fresh. Null if FLOPX does not answer in 4 s. */
export async function h100(nowSec: number, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Compute | null> {
  const key = new Request('https://omenagent.com/_cache/flopx-index');
  try {
    const hit = await caches.default.match(key);
    const body = hit ? await hit.json() : await fetch(API, { signal: AbortSignal.timeout(4000), headers: { accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null));
    if (!hit && body) {
      const put = caches.default.put(key, new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${KEEP_SEC}` } }));
      if (ctx) ctx.waitUntil(put);
      else await put;
    }
    return readIndex(body, nowSec);
  } catch {
    return null;
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The line on a call page. Empty when there is no figure. */
export function computeLine(c: Compute | null | undefined): string {
  if (!c) return '';
  const t = new Date(c.at * 1000).toISOString().slice(11, 16);
  return `<p class="issuer-check mono"><span>${esc(c.gpu)} rental by <a href="${c.url}" rel="noopener">FLOPX</a></span><b>$${c.usd_hr.toFixed(2)} per GPU-hour</b><span>index at ${t} UTC</span><span>Background only, not part of this call</span></p>`;
}
