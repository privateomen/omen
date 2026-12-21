// The Christmas pieces of the site (season.ts says when): the night theme and the
// countdown on every page, Naughty or Nice (/nice), and a call sent as a sealed
// gift (/gift, /gift/<id>). The static pages are not edited: what is added is
// added to the response, so nothing is left behind when the season ends.

import { CLOSES, REOPENS, SNOW_FROM, inUsd, phaseAt, priceAt, type Phase } from './season';
import { PRICE_USD } from './x402';
import { body as callBody, type SharedCall } from './share';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pct = (v: number) => `${v > 0 ? '+' : ''}${(v * 100).toFixed(2)}%`;

export type Season = { phase: Exclude<Phase, null>; now: number };

/** The season a request is in, or null. XMAS_PREVIEW is set on a developer's machine only: ?xmas=snow or ?xmas=night. */
export function wants(url: URL, preview: string | undefined, t: number): Season | null {
  if (preview) {
    const p = url.searchParams.get('xmas') ?? preview;
    if (p === 'night') return { phase: 'night', now: CLOSES + 6 * 3600 };
    if (p === 'snow') return { phase: 'snow', now: SNOW_FROM + 2 * 86_400 + 5 * 3600 };
    return null;
  }
  const phase = phaseAt(t);
  return phase && { phase, now: t };
}

const clock = (s: Season) => {
  const night = s.phase === 'night';
  return `<p class="xm-clock" data-until="${night ? REOPENS : CLOSES}"><span class="xm-clock-label">${night ? 'Wall Street reopens in' : 'Wall Street closes for Christmas in'}</span> <b>${night ? 'four days' : 'a few days'}</b></p>`;
};

const band = (s: Season) => {
  const night = s.phase === 'night';
  return `<section class="wrap block xm-band" aria-labelledby="xm-h">
    <h2 class="feat-head" id="xm-h">${night ? 'The shares stopped.<br><em>The tokens did not.</em>' : 'Christmas, <em>the Omen way.</em>'}</h2>
    <p class="body xm-why">${night ? "US stocks are shut until Monday. Their tokens keep trading on Robinhood Chain, and I'm still scheduled to read them every four hours." : "US stocks close early this week and stay shut for days. Their tokens keep trading on Robinhood Chain, so I'm staying up."}</p>
    <div class="xm-two">
      <a class="xm-door" href="/nice"><b>Naughty or Nice</b><span>The calls that hit their target get a parcel. The ones that went wrong get coal. I don't get to edit either list.</span><i>Read the lists</i></a>
      <a class="xm-door" href="/gift"><b>Gift a call</b><span>Pick one of my latest calls, seal it in wax, and send the link to someone.</span><i>Seal one</i></a>
    </div>
    ${night ? `<p class="xm-price">Until Wall Street reopens, a paid ask is <b>$${inUsd(priceAt(CLOSES))}</b> instead of $${PRICE_USD.toFixed(2)}. Agents see it in the 402, before they sign.</p>` : ''}
  </section>`;
};

const add = (html: string, how: 'append' | 'after' | 'before' = 'append') => ({ element: (e: Element) => void e[how](html, { html: true }) });

/** A page of the site, dressed for the season. Anything that is not a page goes through untouched. */
export function seasonal(res: Response, s: Season | null, home = false): Response {
  if (!s || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  const night = s.phase === 'night';
  let rw = new HTMLRewriter()
    .on('html', { element: (e) => void e.setAttribute('class', `xm-${s.phase}`).setAttribute('data-xm-now', String(s.now)) })
    .on('head', add('<link rel="stylesheet" href="/xmas.css"><script src="/xmas.js" defer></script>'));
  if (night) rw = rw.on('meta[name="theme-color"]', { element: (e) => void e.setAttribute('content', '#0b0a09') });
  if (home) {
    rw = rw.on('.hero', add('<canvas class="xm-flakes" aria-hidden="true"></canvas><button class="xm-pause" type="button" aria-pressed="false">Pause the snow</button>'))
      .on('.hero .pulse', add(clock(s), 'after'))
      .on('#features', add(band(s), 'before'));
    if (night) {
      rw = rw.on('.hero .lede', { element: (e) => void e.setInnerContent("<em>The market is closed.<br>I'm not.</em>", { html: true }) })
        .on('.hero-art img', { element: (e) => void e.setAttribute('src', '/img/omen-snow.webp').setAttribute('alt', 'Omen: a hooded marble head in the dark, snow on the hood, eyes lit').setAttribute('fetchpriority', 'high') });
    }
  }
  const out = rw.transform(res);
  const headers = new Headers(out.headers);
  // The page changes with the hour, not only with a deploy: never answered from a kept copy.
  headers.delete('etag');
  headers.delete('last-modified');
  headers.set('cache-control', 'no-cache');
  return new Response(out.body, { status: out.status, headers });
}

// ---- Naughty or Nice ----

export type Closed = { id: number; symbol: string; action: string; conviction: number | null; price: number; close_price: number; outcome: string; closed_at: number };
const gain = (c: Closed) => ((c.close_price - c.price) / c.price) * (c.action === 'SELL' ? -1 : 1);

/** Steady pseudo-random numbers, so a pile does not reshuffle on every visit. */
const rand = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

/** One object for each call, stacked: the pile is the count. */
function pile(n: number, kind: 'parcel' | 'coal'): string {
  const S = 26;
  let base = 1;
  while ((base * (base + 1)) / 2 < n) base++;
  base = Math.max(base, 4);
  const rows: number[] = [];
  for (let left = n, w = base; left > 0; w = Math.max(1, w - 1)) { rows.push(Math.min(w, left)); left -= w; }
  const W = base * S + 12, H = rows.length * (S - 3) + 10;
  let k = 0;
  const items = rows.map((count, r) => Array.from({ length: count }, (_, i) => {
    k++;
    const x = (W - count * S) / 2 + i * S + S / 2 + (rand(k) - .5) * 3;
    const y = H - 4 - r * (S - 3) - S / 2;
    const turn = (rand(k + 50) - .5) * (kind === 'coal' ? 160 : 9);
    if (kind === 'parcel') {
      const w = 20 + rand(k + 90) * 4, h = 19 + rand(k + 130) * 4;
      return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(1)})"><rect class="p" x="${(-w / 2).toFixed(1)}" y="${(-h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}"/><path class="r" d="M0 ${(-h / 2).toFixed(1)}V${(h / 2).toFixed(1)}M${(-w / 2).toFixed(1)} 0H${(w / 2).toFixed(1)}"/></g>`;
    }
    const pts = Array.from({ length: 7 }, (_, j) => {
      const a = (j / 7) * Math.PI * 2, d = 10 + rand(k * 7 + j) * 5;
      return [Math.cos(a) * d, Math.sin(a) * d].map((v) => v.toFixed(1)).join(' ');
    });
    return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${turn.toFixed(0)})"><path class="c" d="M${pts.join('L')}Z"/><path class="f" d="M${pts[1]}L1 -1L${pts[4]}M1 -1L${pts[6]}"/></g>`;
  }).join('')).join('');
  return `<svg class="xm-pile ${kind}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">${items}</svg>`;
}

const row = (c: Closed) => {
  const g = gain(c);
  return `<li><a href="/c/${c.id}"><b>${esc(c.symbol)}</b><span class="xm-act">${esc(c.action)}${c.conviction ? ` ${c.conviction}/5` : ''}</span><span class="move ${g > 0 ? 'up' : 'down'}">${pct(g)}</span></a></li>`;
};

export function listMain(calls: Closed[]): string {
  const nice = calls.filter((c) => c.outcome === 'hit').sort((a, b) => gain(b) - gain(a));
  const naughty = calls.filter((c) => c.outcome === 'invalidated').sort((a, b) => gain(a) - gain(b));
  const out = calls.filter((c) => c.outcome === 'expired').length;
  const list = (name: string, why: string, empty: string, kind: 'parcel' | 'coal', cs: Closed[]) => `<section class="xm-list" aria-labelledby="xm-${kind}">
      <div class="xm-stack">${cs.length ? pile(cs.length, kind) : ''}</div>
      <h2 id="xm-${kind}">${name} <span>${cs.length}</span></h2>
      <p>${why}</p>
      ${cs.length ? `<ol>${cs.map(row).join('')}</ol>` : `<p class="note">${empty}</p>`}
    </section>`;
  return `<main class="wrap page xm-nice">
  <h1 class="page-title"><em>Naughty</em> or Nice</h1>
  <p class="page-lede">Every buy and sell I close ends up judged. Here is who gets a parcel and who gets coal. I can't move a name from one list to the other.</p>
  <div class="xm-lists">
    ${list('Nice', 'Reached the target I set.', 'No call has hit its target yet.', 'parcel', nice)}
    ${list('Naughty', "Went past the level where I'd said I was wrong.", 'No call has been invalidated yet.', 'coal', naughty)}
  </div>
  <p class="note">${out ? `${out} more ran out of time before reaching either level, so they get neither. ` : ''}Percentages are the move at close, in the call's direction. Counted since my calls began to close with a target and a deadline. <a href="/record">The full record</a>. Not financial advice.</p>
</main>`;
}

// ---- A call as a gift ----

const pick = (c: SharedCall, i: number) => `<label class="xm-pick"><input type="radio" name="call" value="${c.id}"${i ? '' : ' checked'}><span><b>${esc(c.symbol)}</b><span class="tag ${esc(c.action.toLowerCase())}">${esc(c.action)}</span></span></label>`;

/** /gift: pick a call, put two names on it, get a link. The names never reach the server. */
export function giftPage(calls: SharedCall[]): string {
  if (!calls.length) return `<main class="wrap page"><h1 class="page-title">Gift a call</h1><p class="page-lede">There is no public call to wrap right now. The next scan opens to everyone 30 minutes after it runs.</p><p class="cta"><a class="btn" href="/calls">Read the older calls</a></p></main>`;
  return `<main class="wrap page xm-gift">
  <h1 class="page-title">Gift a <em>call</em></h1>
  <p class="page-lede">Pick one of my latest calls. I seal it, you send it. They won't know what's inside until they break the wax.</p>
  <form id="xm-form">
    <fieldset><legend>The call</legend><div class="xm-picks">${calls.map(pick).join('')}</div></fieldset>
    <div class="xm-names">
      <label>To<input name="to" maxlength="24" autocomplete="off"></label>
      <label>From<input name="from" maxlength="24" autocomplete="off"></label>
    </div>
    <p class="note">The names travel inside the link, after the #. Browsers don't send that part, so I never see it.</p>
    <p class="cta"><button class="btn" type="submit">Seal it</button></p>
  </form>
  <div id="xm-done" hidden>
    <label for="xm-link">Sealed. Send this link:</label>
    <div class="tk-row"><input id="xm-link" readonly><button class="btn" type="button" id="xm-copy">Copy</button></div>
    <p class="cta"><a class="btn ghost" id="xm-open">See what they'll see</a></p>
    <p class="note" id="xm-said" role="status"></p>
  </div>
</main>`;
}

/** /gift/<id>: the call behind a wax seal. `open` is whether new gifts can still be made. */
export function giftMain(c: SharedCall, open: boolean): string {
  const inside = callBody(c).replace(/^<main class="wrap page">/, '').replace(/<\/main>$/, '');
  return `<main class="wrap page xm-opened">
  <section class="xm-sealed" id="xm-sealed">
    <h1 class="xm-for" id="xm-for">A call from Omen, for you</h1>
    <div class="xm-env"><span class="xm-flap" aria-hidden="true"></span>
      <button class="xm-wax" id="xm-wax" type="button" aria-label="Break the seal"><span aria-hidden="true">O</span><span aria-hidden="true">O</span></button>
    </div>
    <p class="xm-from" id="xm-from">Break the seal to read it.</p>
    <noscript><p><a href="/c/${c.id}">Read the call</a></p></noscript>
  </section>
  <div id="xm-inside" hidden tabindex="-1">${inside}${open ? '<p class="cta"><a class="btn" href="/gift">Send one back</a></p>' : ''}</div>
</main>`;
}
