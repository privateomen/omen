// Shareable call pages (7 Dec 2026): omenagent.com/c/<id>, one call on its own
// page, with the preview X and Telegram show when the link is posted. Built from
// the site's own Calls page, so the nav, styles and footer are the site's; only
// the head's titles and the main block change. A scan call still in holders'
// early window is not shown until it is public.

import { computeLine } from './flopx';
import { fundingLine } from './stockpit';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const money = (n: number | null | undefined) => (n == null ? '—' : n >= 1 ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${Number(n.toPrecision(4))}`);
const level = (n: number | null | undefined) => (n == null ? '—' : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))));
const pct = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(2)}%`;
const dots = (n: number | null | undefined) => (n ? '●'.repeat(n) + '○'.repeat(5 - n) : '');
const when = (at: number) => {
  const d = new Date(at * 1000);
  return `${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCFullYear()}, ${d.toISOString().slice(11, 16)} UTC`;
};
const LABEL: Record<string, string> = { working: 'Working', against: 'Against', invalidated: 'Invalidated', flat: 'Flat', hit: 'Hit target', expired: 'Expired' };

/** "2026-12-25" as "25 Dec 2026". */
const day = (iso: string): string => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export type SharedCall = Record<string, any> & { id: number; symbol: string; action: string; at: number };

/** The one-line summary: the page title and the link preview's title. */
export function title(c: SharedCall): string {
  return `Omen: ${c.action} ${c.symbol}${c.conviction ? `, ${c.conviction}/5` : ''}`;
}

/** The link preview's description: the levels, and how it stands. */
export function description(c: SharedCall): string {
  const parts = [c.entry_lo != null ? `Entry ${level(c.entry_lo)}–${level(c.entry_hi)}` : null, c.target != null ? `Target ${level(c.target)}` : null, c.invalidation != null ? `Invalidation ${level(c.invalidation)}` : null];
  const stand = c.closed ? `Closed: ${LABEL[c.outcome] ?? c.outcome}, ${pct(c.move)}.` : c.move != null ? `Since: ${pct(c.move)}${c.state ? `, ${LABEL[c.state] ?? c.state}` : ''}.` : '';
  return `${parts.filter(Boolean).join(' · ')}. ${stand} A private agent on Robinhood Chain. Not financial advice.`.replace(/\s+/g, ' ').trim();
}

/** The main block: the call as a card, how it stands, and where to go next. */
export function body(c: SharedCall): string {
  const ask = `https://chat.omenagent.com/?ask=${encodeURIComponent(`What's your call on ${c.symbol} right now?`)}`;
  const shown = c.closed ? c.close_price : c.price_now;
  const nums = [`<span>${money(c.price)}</span>`];
  if (shown != null) {
    nums.push('<span class="arrow">→</span>', `<span>${money(shown)}</span>`);
    if (c.move != null) nums.push(`<span class="move ${c.move > 0 ? 'up' : c.move < 0 ? 'down' : 'flat'}">${pct(c.move)}</span>`);
    if (c.state) nums.push(`<span class="state ${esc(c.state)}">${esc(LABEL[c.state] ?? c.state)}${c.closed ? ' · closed' : ''}</span>`);
  }
  const horizon = c.horizon_sec ? (c.horizon_sec % 86_400 === 0 ? `${c.horizon_sec / 86_400}d` : `${Math.round(c.horizon_sec / 3600)}h`) : null;
  const levels = [
    c.entry_lo != null ? `<span>Entry ${level(c.entry_lo)}–${level(c.entry_hi)}</span>` : '',
    c.target != null ? `<span>Target ${level(c.target)}</span>` : '',
    c.invalidation != null ? `<span>Invalidation ${level(c.invalidation)}</span>` : '',
    horizon ? `<span>Horizon ${horizon}</span>` : '',
  ].join('');
  return `<main class="wrap page">
  <p class="label mono">The omen · ${esc(when(c.at))} · ${c.source === 'scan' ? 'scan' : 'asked'}</p>
  <h1 class="page-title">${esc(c.symbol)}</h1>
  ${c.headline ? `<p class="page-lede">${esc(c.headline)}</p>` : ''}
  <article class="card">
    <header><b class="sym">${esc(c.symbol)}</b><span class="tag ${esc(c.action.toLowerCase())}">${esc(c.action)}</span>${c.conviction ? `<span class="conv" title="Conviction ${c.conviction} of 5">${dots(c.conviction)}</span>` : ''}</header>
    <p class="nums">${nums.join('')}</p>
    <p class="levels">${levels}</p>
    ${c.why ? `<p class="why">${esc(c.why)}</p>` : ''}
    ${c.risk ? `<p class="risk"><i>Risk. </i>${esc(c.risk)}</p>` : ''}
  </article>
  ${c.corrected ? `<p class="note"><b>Corrected ${esc(day(c.corrected.on))}.</b> ${esc(c.corrected.why)}</p>` : ''}
  ${issuerCheck(c.check)}
  ${waferCheck(c.wafer)}
  ${contractCheck(c.contract)}
  ${computeLine(c.compute)}
  ${fundingLine(c.funding)}
  ${c.quotable ? `<section id="quote" class="quote" data-call="${c.id}" aria-live="polite" hidden></section>` : ''}
  <div class="chips big" style="margin-top:28px">
    <a class="chip" href="${esc(ask)}">Ask me about ${esc(c.symbol)}, privately →</a>
    <a class="chip" href="/calls?symbol=${encodeURIComponent(c.symbol)}">Every ${esc(c.symbol)} call</a>
    <a class="chip" href="/replay?symbol=${encodeURIComponent(c.symbol)}">Replay ${esc(c.symbol)} →</a>
    <a class="chip" href="/record">My record</a>
  </div>
  <p class="note">Every call I make stays up, held against the price now${c.target != null ? ', and since v2 closes once: target hit, invalidated or expired' : ''}. Not financial advice.</p>
</main>`;
}

const ISSUER: Record<string, string> = { robinhood: 'Robinhood', ondo: 'Ondo', coinbase: 'Coinbase' };

/**
 * Proof of Stock's issuer check of the token, from the scan before the call:
 * the verdict, when they checked, and the token's passport. Unknown is shown
 * as unknown, never as verified (their terms).
 */
export function issuerCheck(k: { status: string; issuer?: string | null; imitates?: string | null; checked_at?: string | null; at: number; passport: string } | null | undefined): string {
  if (!k) return '';
  const verdict =
    k.status === 'listed' ? `On ${ISSUER[k.issuer ?? ''] ?? 'the issuer'}'s own list`
    : k.status === 'impostor' ? `Imitates ${k.imitates ?? 'a listed token'}`
    : k.status === 'not_listed' ? 'Not on a stock issuer\'s list'
    : 'Unknown';
  const t = k.checked_at ? Math.floor(Date.parse(k.checked_at) / 1000) : k.at;
  return `<p class="issuer-check mono"><span>Issuer check by <a href="https://proofofstock.com" rel="noopener">Proof of Stock</a></span><b class="pos-${esc(k.status)}">${esc(verdict)}</b><span>${k.checked_at ? 'checked' : 'asked'} ${esc(when(t))}</span><a href="${esc(k.passport)}" rel="noopener">Token passport →</a></p>`;
}

/**
 * Wafermap's check of a BUY or SELL, paid by Omen over x402 before the call
 * went out (wafermap.ts), with the payment's transaction. A check that did not
 * run says so, with the reason.
 */
export function waferCheck(w: { ok: boolean; kind: string; premium_pct: number | null; level: string | null; tx: string | null; usd: number | null; error: string | null; at: number } | null | undefined): string {
  if (!w) return '';
  if (!w.ok) return `<p class="issuer-check mono"><span>Wafermap check</span><b>Not checked</b><span>${esc(w.error ?? 'no answer')}</span></p>`;
  const verdict =
    w.kind === 'stock-signal'
      ? `DEX vs Chainlink ${w.premium_pct == null ? 'n/a' : `${w.premium_pct > 0 ? '+' : ''}${w.premium_pct.toFixed(2)}%`}${w.level ? ` · ${w.level}` : ''}`
      : `Rule dd-1: ${w.level ?? 'n/a'}`;
  const receipt = w.tx ? `<a href="https://robinhoodchain.blockscout.com/tx/${esc(w.tx)}" rel="noopener">Paid $${(w.usd ?? 0).toFixed(3)} · receipt →</a>` : '';
  return `<p class="issuer-check mono"><span>Checked before the call by <a href="https://wafermap.xyz" rel="noopener">Wafermap</a></span><b>${esc(verdict)}</b><span>${esc(when(w.at))}</span>${receipt}</p>`;
}

/** Enclaus's limits field (JSON text) as "key value" pairs. */
export function limitsText(raw: string | null | undefined): string {
  // Enclaus sends no limits with an answer refused before the scan (a Yul contract, say): said so, not guessed.
  if (!raw) return 'limits: not returned with this answer';
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    const parts = Object.entries(o).filter(([k, v]) => k !== 'name' && v != null && typeof v !== 'object').map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').toLowerCase()} ${v}`);
    return parts.length ? `limits: ${parts.join(' · ')}` : 'limits: not returned with this answer';
  } catch {
    return 'limits not returned';
  }
}

/**
 * Enclaus's contract check of a non-stock token (enclaus.ts), in its own box: a
 * contract check, not part of the call. Their terms: none-found is never shown
 * as safe, could-not-check is shown as that, and their limits go with the result.
 */
export function contractCheck(e: { status: string; summary: string | null; tried: number | null; contract: string | null; limits: string | null; at: number } | null | undefined): string {
  if (!e) return '';
  const verdict =
    e.status === 'none-found' ? `No exploit found by Enclaus${e.tried ? ` (${e.tried} tried)` : ''}. Not an audit.`
    : e.status === 'exploit-found' ? 'Exploit found by Enclaus'
    : `Could not check${e.summary ? `: ${e.summary}` : ''}`;
  return `<p class="issuer-check mono"><span>Contract check by <a href="https://enclaus.dev" rel="noopener">Enclaus</a>${e.contract ? ` · ${esc(e.contract)}` : ''}</span><b class="enc-${esc(e.status)}">${esc(verdict)}</b><span>checked ${esc(when(e.at))}</span><span>${esc(limitsText(e.limits))}</span></p>`;
}

/** A call not public yet: it is with $OMEN holders until `publicAt`. */
export function heldBody(symbol: string, publicAt: number): string {
  return `<main class="wrap page">
  <h1 class="page-title">${esc(symbol)}</h1>
  <p class="page-lede">This call is with $OMEN holders first. It is public at ${esc(when(publicAt))}.</p>
  <div class="chips big"><a class="chip" href="/token">What holding $OMEN gets you →</a><a class="chip" href="/calls">Every public call</a></div>
</main>`;
}

/** The site's Calls page, with this call's head and main block in place of the list's. */
export function page(template: string, opts: { title: string; description: string; url: string; main: string }): string {
  const t = esc(opts.title);
  const d = esc(opts.description);
  return template
    .replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${d}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${t}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${d}">`)
    .replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${esc(opts.url)}">`)
    .replace(/<meta name="twitter:card" content="[^"]*">/, `<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:title" content="${t}">\n<meta name="twitter:description" content="${d}">`)
    .replace('data-page="calls"', 'data-page="call"')
    .replace(/<main class="wrap page">[\s\S]*?<\/main>/, opts.main);
}
