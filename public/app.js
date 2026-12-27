// omenagent.com. Each page fills itself from the Worker's /api routes.
const $ = (id) => document.getElementById(id);
const PAGE = document.body.dataset.page;
// The watchlist grows by each week's vote: read it, with the starting ten if that fails.
let SYMBOLS = ['NVDA', 'GOOGL', 'CRCL', 'TSLA', 'WALLET', 'META', 'MSTR', 'PLTR', 'AMZN', 'AAPL'];
const watched = fetch('/api/watchlist').then((r) => r.json()).then((d) => { if (d.watchlist?.length) SYMBOLS = d.watchlist.map((w) => w.symbol); }).catch(() => {});
const SCAN_SEC = 4 * 3600;

// ---- Formatting ----

const nowSec = () => Math.floor(Date.now() / 1000);
function ago(sec) {
  if (sec < 90) return 'just now';
  if (sec < 5400) return `${Math.round(sec / 60)} min ago`;
  if (sec < 172800) return `${Math.round(sec / 3600)} h ago`;
  return `${Math.round(sec / 86400)} days ago`;
}
function until(sec) {
  if (sec <= 60) return 'any moment';
  if (sec < 5400) return `in ${Math.round(sec / 60)} min`;
  return `in ${Math.round(sec / 3600)} h`;
}
const when = (t) => new Date(t * 1000).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function price(n) {
  if (n == null) return '—';
  if (n >= 1) return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `$${n.toPrecision(4).replace(/0+$/, '')}`;
}
const level = (n) => (n == null ? '—' : n >= 1 ? n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n.toPrecision(3));
function usd(n) {
  if (n == null) return '—';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}
function pct(n, digits = 1) {
  if (n == null) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}
const dots = (n) => (n ? '●'.repeat(n) + '○'.repeat(5 - n) : '');

/** Build an element: el('p.why', 'text') or el('div', {class}, ...children). */
function el(tag, ...kids) {
  const [name, ...cls] = tag.split('.');
  const e = document.createElement(name);
  if (cls.length) e.className = cls.join(' ');
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (typeof k === 'object' && !(k instanceof Node)) Object.assign(e, k);
    else e.append(k);
  }
  return e;
}

const STATE = { working: 'Working', against: 'Against', invalidated: 'Invalidated', flat: 'Flat', hit: 'Hit target', expired: 'Expired' };
const horizonText = (sec) => (sec % 86_400 === 0 ? `${sec / 86_400}d` : `${Math.round(sec / 3_600)}h`);

/** One call, as a card. */
function card(c, { symbol = true } = {}) {
  const head = el('header',
    symbol && el('b.sym', c.symbol),
    el(`span.tag.${c.action.toLowerCase()}`, c.action),
    c.conviction ? el('span.conv', { title: `Conviction ${c.conviction} of 5` }, dots(c.conviction)) : null,
    el('a.permalink', { href: `/c/${c.id}`, title: 'This call on its own page, to share' }, el('time', { dateTime: new Date(c.at * 1000).toISOString(), title: when(c.at) }, ago(nowSec() - c.at))));
  const nums = el('p.nums', el('span', price(c.price)));
  // A closed v2 call shows where it closed, for good; an open one, the price now.
  const shown = c.closed ? c.close_price : c.price_now;
  if (shown != null) {
    nums.append(el('span.arrow', '→'), el('span', price(shown)));
    if (c.move != null) nums.append(el(`span.move.${c.move > 0 ? 'up' : c.move < 0 ? 'down' : 'flat'}`, pct(c.move * 100)));
    if (c.state) nums.append(el(`span.state.${c.state}`, c.closed ? `${STATE[c.state]} · closed` : STATE[c.state]));
  }
  const levels = el('p.levels',
    c.entry_lo != null ? el('span', `Entry ${level(c.entry_lo)}–${level(c.entry_hi)}`) : null,
    c.target != null ? el('span', `Target ${level(c.target)}`) : null,
    c.invalidation != null ? el('span', `Invalidation ${level(c.invalidation)}`) : null,
    c.horizon_sec ? el('span', `Horizon ${horizonText(c.horizon_sec)}`) : null);
  return el('article.card', head, nums, levels, c.why && el('p.why', c.why), c.risk && el('p.risk', el('i', 'Risk. '), c.risk));
}

// ---- Holder proof ----
// One signature from the wallet, good for a day (src/holder.ts). Kept in this
// browser only, and sent with every read so held-back calls come through.
const PROOF_KEY = 'omen-holder';
const PROOF_SEC = 86_400;
function proof() {
  try {
    const p = JSON.parse(localStorage.getItem(PROOF_KEY) || 'null');
    if (p && nowSec() - p.issued < PROOF_SEC - 300) return p;
    localStorage.removeItem(PROOF_KEY);
  } catch {}
  return null;
}
const proofHeader = () => {
  const p = proof();
  return p ? { 'x-omen-holder': btoa(JSON.stringify(p)) } : {};
};
function dropProof() {
  try { localStorage.removeItem(PROOF_KEY); } catch {}
}

async function signIn() {
  const eth = window.ethereum;
  if (!eth) throw new Error('No wallet in this browser. Open this page in a wallet app, or install one.');
  const [account] = await eth.request({ method: 'eth_requestAccounts' });
  if (!account) throw new Error('No account was shared.');
  const m = await get(`/api/holder/message?wallet=${account}`);
  const hexMsg = '0x' + [...new TextEncoder().encode(m.message)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const signature = await eth.request({ method: 'personal_sign', params: [hexMsg, account] });
  const p = { wallet: m.wallet, issued: m.issued, signature };
  try { localStorage.setItem(PROOF_KEY, JSON.stringify(p)); } catch {}
  return p;
}

async function get(path) {
  // no-cache: always ask again, so an answer a browser kept from before is never shown.
  const res = await fetch(path, { headers: proofHeader(), cache: 'no-cache' });
  if (res.status === 400) {
    const body = await res.clone().json().catch(() => ({}));
    if (body.error === 'holder_invalid') dropProof();
  }
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** A line saying the latest scan is with holders for now, and when it opens. */
function earlyNote(early) {
  if (!early) return null;
  const at = new Date(early.public_at * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return el('p.note', `The latest scan's ${early.calls} call${early.calls === 1 ? ' is' : 's are'} with $OMEN holders first. Public at ${at}. `, el('a', { href: '/token' }, 'Hold $OMEN →'));
}

// ---- Home ----

function renderStanding(o) {
  const now = o.at;
  const s = o.standing || {};
  const alive = s.alive || {};
  const lastScan = (o.runs || []).find((r) => r.kind === 'scheduled');
  if (o.status === 'active') $('dot').classList.add('on');
  const bits = [o.status === 'active' ? 'Awake' : 'Resting'];
  if (o.stats?.last_good_run_at) bits.push(`last call ${ago(now - o.stats.last_good_run_at)}`);
  if (o.status === 'active' && lastScan) bits.push(`next scan ${until(lastScan.at + SCAN_SEC - now)}`);
  $('pulse').textContent = bits.join(' · ');
  if (o.evaluation?.score != null) $('score').textContent = `${o.evaluation.score}/100`;
  if (o.stats) $('runs').textContent = String(o.stats.good_runs);

  if (o.token) {
    $('token-lede').textContent = 'Live on Robinhood Chain, launched through OffRouter Studio and bound to this agent.';
    const copy = el('button.copy', 'Copy');
    copy.onclick = () => navigator.clipboard?.writeText(o.token).then(() => { copy.textContent = 'Copied'; setTimeout(() => (copy.textContent = 'Copy'), 1500); });
    $('contract').replaceChildren(el('span.addr', o.token), copy);
    $('ready').textContent = 'Launched';
    $('token-links').replaceChildren(...[
      ['Trade', `https://studio.offrouter.org/#token/${o.token}`],
      ['Chart', `https://dexscreener.com/robinhood/${o.token}`],
      ['Explorer', `https://robinhoodchain.blockscout.com/token/${o.token}`],
    ].map(([label, href]) => el('a', { href, textContent: label, target: '_blank', rel: 'noopener' })));
    $('token-links').hidden = false;
  } else if (s.ready) {
    $('ready').textContent = 'Eligible now. Launching soon.';
  } else {
    const parts = [s.working?.passed ? `Judged ${s.working.score}/100` : 'Awaiting a passing judge score'];
    const due = o.stats?.first_good_run_at ? o.stats.first_good_run_at + (alive.needs_sec || 86400) : null;
    parts.push(due && due > now ? `eligible ${when(due)}` : `${Math.min(alive.good_runs || 0, alive.needs_runs || 5)} of ${alive.needs_runs || 5} runs`);
    $('ready').textContent = parts.join(' · ');
  }
}

async function home() {
  const load = async () => {
    get('/api/omen').then(renderStanding).catch(() => ($('pulse').textContent = 'Quiet for now'));
    try {
      const { calls, early } = await get('/api/calls?limit=12');
      $('latest-early')?.replaceChildren(...[earlyNote(early)].filter(Boolean));
      if (!calls.length) return ($('latest-head').textContent = 'No calls yet.');
      // The newest run: every call made at the same moment.
      const run = calls.filter((c) => c.at === calls[0].at);
      $('latest-head').textContent = `${run[0].headline || 'The omen'} · ${ago(nowSec() - run[0].at)}`;
      $('latest-calls').replaceChildren(...run.slice(0, 6).map((c) => card(c)));
    } catch {
      $('latest-head').textContent = 'Quiet for now.';
    }
  };
  load();
  setInterval(load, 60_000);
}

// ---- Calls ----

async function callsPage() {
  await watched;
  const params = new URLSearchParams(location.search);
  let active = (params.get('symbol') || '').toUpperCase();
  const chips = $('filters');
  const draw = () => chips.replaceChildren(...['All', ...SYMBOLS].map((s) => {
    const on = (s === 'All' && !active) || s === active;
    const b = el(`button.chip${on ? '.on' : ''}`, s);
    b.onclick = () => {
      active = s === 'All' ? '' : s;
      history.replaceState(null, '', active ? `?symbol=${active}` : location.pathname);
      draw();
      load();
    };
    return b;
  }));
  const load = async () => {
    try {
      const { calls, early } = await get(`/api/calls?limit=200${active ? `&symbol=${active}` : ''}`);
      $('early').replaceChildren(...[earlyNote(early)].filter(Boolean));
      const directional = calls.filter((c) => c.state);
      const n = (s) => directional.filter((c) => c.state === s).length;
      $('tally').textContent = calls.length
        ? `${calls.length} call${calls.length === 1 ? '' : 's'} · ${n('working')} working · ${n('against')} against · ${n('invalidated')} invalidated · ${calls.length - directional.length} wait, at the price now`
        : '';
      if (!calls.length) return $('feed').replaceChildren(el('p.muted', 'No calls on this token yet. ', el('a', { href: `/ask${active ? `?symbol=${active}` : ''}` }, 'Ask Omen for one.')));
      // Grouped by run: the calls made at the same moment, under that run's line.
      const groups = [];
      for (const c of calls) {
        const g = groups[groups.length - 1];
        if (g && g.at === c.at) g.calls.push(c);
        else groups.push({ at: c.at, headline: c.headline, source: c.source, calls: [c] });
      }
      $('feed').replaceChildren(...groups.map((g) => el('section.run',
        el('p.run-head', el('span', g.headline || 'The omen'), el('span.mono.muted', `${g.source === 'scan' ? 'Scan' : 'Asked'} · ${when(g.at)}`)),
        el('div.cards', ...g.calls.map((c) => card(c))))));
    } catch {
      $('feed').replaceChildren(el('p.muted', 'Could not read the calls just now.'));
    }
  };
  draw();
  load();
  setInterval(load, 60_000);
}

// ---- Alerts ----

async function alertsPage() {
  const btn = $('al-btn'), say = (t) => { $('al-say').textContent = t; }, sayWallet = (t) => { $('al-wallet-say').textContent = t; };
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const post = async (path, body, method = 'POST') => {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json', ...proofHeader() }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (d.error === 'holder_invalid') dropProof();
    if (!res.ok) throw new Error(d.message || 'That did not work. Try again in a minute.');
    return d;
  };

  let info, sub = null, state = { on: false }, picked = null; // picked: null = the whole watchlist
  try {
    info = await get('/api/alerts');
  } catch {
    say('Alerts are not answering just now. Try again in a few minutes.');
    return;
  }

  const draw = (busy = false) => {
    $('al-symbols').replaceChildren(...['All', ...info.symbols].map((s) => {
      const on = s === 'All' ? !picked : !!picked?.has(s);
      const b = el(`button.chip${on ? '.on' : ''}`, { type: 'button', disabled: busy || !can }, s);
      b.setAttribute('aria-pressed', String(on));
      b.onclick = async () => {
        if (s === 'All') picked = null;
        else {
          const next = new Set(picked ?? []);
          if (!next.delete(s)) next.add(s);
          picked = next.size && next.size < info.symbols.length ? next : null;
        }
        draw();
        [...$('al-symbols').children].find((c) => c.textContent === s)?.focus();
        if (state.on) await save('Saved.');
      };
      return b;
    }));
    btn.disabled = busy || !can;
    btn.textContent = state.on ? 'Turn off alerts' : 'Turn on alerts';
    btn.classList.toggle('ghost', !!state.on);
    wallet();
  };

  const save = async (done, code) => {
    try {
      state = await post('/api/alerts', { subscription: sub.toJSON(), symbols: picked ? [...picked] : null, code });
      say(done);
      return true;
    } catch (e) {
      (code ? sayWallet : say)(e.message);
      return false;
    }
  };

  const on = async () => {
    // Asked first, straight from the tap: browsers refuse a prompt that comes later.
    const allowed = await Notification.requestPermission();
    if (allowed !== 'granted') return say(allowed === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser’s settings, then come back.' : 'Your browser needs your OK before Omen can send anything.');
    const reg = await navigator.serviceWorker.register('/alerts-sw.js');
    await navigator.serviceWorker.ready;
    const key = bytes(info.key);
    sub = await reg.pushManager.getSubscription();
    // Made for an older key: useless now, so start over.
    if (sub?.options?.applicationServerKey && String(new Uint8Array(sub.options.applicationServerKey)) !== String(key)) { await sub.unsubscribe(); sub = null; }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await save('On. The first one is on its way to this device now.');
  };

  const off = async () => {
    await post('/api/alerts', { endpoint: sub.endpoint }, 'DELETE');
    await sub.unsubscribe().catch(() => {});
    sub = null;
    state = { on: false };
    say('Off. Your choices are deleted.');
  };

  btn.onclick = async () => {
    say(state.on ? 'Turning off…' : 'Turning on…');
    draw(true);
    try { await (state.on ? off() : on()); } catch (e) { say(e?.message || 'That did not work. Try again in a minute.'); }
    draw();
  };

  // The wallet is often in another browser than the phone's own: sign there, carry a code here.
  const wallet = () => {
    const box = $('al-wallet');
    if (state.early) return box.replaceChildren(el('p.al-on', 'Linked. Early alerts come to this device while the wallet holds enough.'));
    const parts = [];
    if (window.ethereum) {
      const sign = el('button.btn', { type: 'button' }, state.on ? 'Sign to link' : 'Sign and get a code');
      sign.onclick = async () => {
        sayWallet('');
        sign.disabled = true;
        try {
          if (!proof()) await signIn();
          if (state.on) {
            const h = await get('/api/holder');
            if (!h.holder) throw new Error(`That wallet holds ${whole(h.balance ?? 0)} $OMEN. Early alerts need ${whole(h.min)}.`);
            if (await save('Saved.')) { draw(); sayWallet(''); return; }
          } else {
            const { code } = await post('/api/alerts/code', {});
            box.replaceChildren(el('p.al-code.mono', `${code.slice(0, 4)} ${code.slice(4)}`));
            sayWallet('Open this page on the phone that should get the alerts, turn them on, and type this code. It works once, for ten minutes.');
            return;
          }
        } catch (e) {
          sayWallet(e?.code === 4001 ? 'Signing was cancelled.' : e?.message || 'Could not sign in.');
        }
        sign.disabled = false;
      };
      parts.push(el('p.al-go', sign));
    }
    if (state.on) {
      const input = el('input', { id: 'al-code', autocomplete: 'off', spellcheck: false, maxLength: 12, placeholder: 'ABCD 2345' });
      const form = el('form.tk-form', el('label', { htmlFor: 'al-code' }, window.ethereum ? 'Wallet on another device? Type its code:' : 'Open this page in the browser with your wallet, sign, and type the code it gives you:'),
        el('div.tk-row', input, el('button.btn', { type: 'submit' }, 'Link')));
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!input.value.trim()) return input.focus();
        sayWallet('Checking…');
        if (await save('Saved.', input.value)) { sayWallet(''); draw(); }
      };
      parts.push(form);
    }
    if (!parts.length) parts.push(el('p.al-on', can ? 'Turn on alerts first. Then you can link a wallet here.' : 'Open this page in the browser with your wallet to get a code for your phone.'));
    box.replaceChildren(...parts);
  };

  if (!can) say(ios ? 'On iPhone and iPad, alerts work from the Home Screen. In Safari, tap Share (it may sit under the ••• button), then Add to Home Screen (it may sit under View More). Open Omen from its new icon and turn alerts on there.' : 'This browser cannot receive alerts. Open this page in Chrome, Edge, Firefox or Safari.');
  else {
    const reg = await navigator.serviceWorker.getRegistration('/alerts').catch(() => null);
    sub = (await reg?.pushManager.getSubscription().catch(() => null)) ?? null;
    if (sub) {
      state = await post('/api/alerts/status', { endpoint: sub.endpoint }).catch(() => ({ on: false }));
      if (state.symbols) picked = new Set(state.symbols);
      if (state.on) say('On for this device.');
    }
  }
  draw();
}

// ---- Markets ----

async function marketsPage() {
  const load = async () => {
    try {
      const { markets, at, prices_at } = await get('/api/markets');
      $('rows').replaceChildren(...markets.map((m) => {
        const c = m.call;
        const sign = (v) => (v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '');
        return el('tr',
          el('td', el('b.sym', m.symbol), m.pair ? el('a.mono.muted.pair.hide-s', { href: m.pair, target: '_blank', rel: 'noopener' }, 'chart') : null,
            // FLOPX's H100 rental price: background for the reader, not part of the call.
            m.compute ? el('a.mono.muted.compute', { href: m.compute.url, rel: 'noopener', title: `NVIDIA ${m.compute.gpu} rental, the FLOPX index. Background only, not part of Omen's call.` }, `${m.compute.gpu.replace(' SXM', '')} rent $${m.compute.usd_hr.toFixed(2)}/hr · FLOPX`) : null,
            // Stockpit's 7-day perp funding on Lighter: background for the reader, not part of the call.
            m.funding ? el('a.mono.muted.compute', { href: m.funding.url, rel: 'noopener', title: `Perp funding on Lighter over ${m.funding.hours} hours, read by Stockpit. Background only, not part of Omen's call.` }, `longs paid ${m.funding.longs_paid_hours}/${m.funding.hours}h · ${m.funding.avg_apr_pct > 0 ? '+' : ''}${m.funding.avg_apr_pct.toFixed(1)}% APR · Stockpit`) : null),
          el('td.r.num', price(m.price)),
          el(`td.r.num.hide-s.${sign(m.change_1h)}`, pct(m.change_1h)),
          el(`td.r.num.${sign(m.change_24h)}`, pct(m.change_24h)),
          el('td.r.num.hide-s', usd(m.liquidity)),
          el('td.r.num.hide-s', usd(m.volume)),
          el('td', c
            ? el('a.callcell', { href: `/calls?symbol=${m.symbol}` }, el(`span.tag.${c.action.toLowerCase()}`, c.action), el('span.conv.hide-s', dots(c.conviction)), el('span.muted.hide-s', ago(nowSec() - c.at)))
            : el('span.muted', 'No call yet')),
          el('td.r.hide-s', el('a.ask-link.mono', { href: `/ask?symbol=${m.symbol}` }, 'Ask')));
      }));
      // While DexScreener refuses, the server serves its last good prices: say how old they are.
      const pricedAt = prices_at || at;
      const clock = new Date(pricedAt * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      $('updated').textContent = at - pricedAt > 300 ? `Prices as of ${clock} · DexScreener is not answering, retrying` : `Live from DexScreener · ${clock}`;
    } catch {
      // A refresh that fails keeps the rows already shown.
      if (!$('rows').querySelector('.sym')) $('rows').replaceChildren(el('tr', el('td.muted', { colSpan: 8 }, 'Could not read the markets just now.')));
    }
  };
  load();
  setInterval(load, 30_000);
}

// ---- Record ----

/** Calibration: per conviction level, how the buys and sells stand, and (v2) how many closed at their target. */
function calibration(r, convs) {
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
  const levels = convs.filter((k) => r.by_conviction[k].trades > 0 && k !== '?');
  if (!levels.length) return $('r-cal').replaceChildren(el('p.muted', 'No buys or sells to count yet.'));
  $('r-cal').replaceChildren(...levels.map((k) => {
    const t = r.by_conviction[k];
    const w = pct(t.working, t.trades), i = pct(t.invalidated, t.trades);
    const v = r.v2?.by_conviction?.[k];
    return el('div.cal-row',
      el('span.conv', { title: `Conviction ${k} of 5` }, dots(Number(k))),
      el('div.cal-track',
        el('span.w', { style: `width:${w}%`, title: `${t.working} working` }),
        el('span.a', { style: `width:${Math.max(0, 100 - w - i)}%`, title: `${t.against + t.flat} against or flat` }),
        el('span.i', { style: `width:${i}%`, title: `${t.invalidated} invalidated` })),
      el('span.cal-num', el('b', `${w}%`), el('span.muted', ` of ${t.trades}`)),
      v && v.closed ? el('span.cal-v2', `v2 closed: ${v.hit} of ${v.closed} hit target`) : null);
  }));
  // Say plainly what the bars show, best and worst level by working share (levels with 10+ calls only).
  const big = levels.filter((k) => r.by_conviction[k].trades >= 10).map((k) => ({ k, w: pct(r.by_conviction[k].working, r.by_conviction[k].trades) }));
  if (big.length >= 2) {
    const top = big.reduce((a, b) => (b.k > a.k ? b : a));
    const best = big.reduce((a, b) => (b.w > a.w ? b : a));
    $('r-cal-lede').textContent = top.k === best.k
      ? `My most confident calls (${top.k}/5) work most often: ${top.w}%. Conviction is earning its dots.`
      : `My ${top.k}/5 calls work ${top.w}% of the time, my ${best.k}/5 calls ${best.w}%. My highest conviction is not my best yet, and this chart stays up until it is.`;
  }
}

const MODEL_NAME = { 'deepseek-v4.1-flash': 'DeepSeek V4.1 Flash', 'glm-5.3': 'GLM 5.3', 'kimi-k3': 'Kimi K3', 'gemma-4-31b': 'Gemma 4 31B' };
const dayText = (at) => new Date(at * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The model bake-off (v2.bakeoff): one row a model, then the ones still to come. */
function bakeoff(b) {
  if (!b?.models?.length) return;
  const rows = b.models.map((m) => {
    const name = m.model === 'untracked' ? 'Gemma 4 31B' : MODEL_NAME[m.model] ?? m.model;
    const when = m.model === 'untracked' ? 'before 8 Dec' : m.model === b.now ? 'now' : m.since ? `from ${dayText(m.since)}` : '';
    return el('tr',
      el('td', el('b', name), when ? el('span.model-when.muted.mono', when) : null),
      el('td.r.num', m.scans ? `${m.readable}/${m.scans}` : '—'),
      el('td.r.num.hide-s', String(m.trades)),
      el('td.r.num', m.closed ? el('span', el('span.state.working', `${m.hit}`), el('span.muted', ` / ${m.closed}`)) : el('span.muted', m.trades ? 'open' : '—')),
      el('td.r.num', m.avg_return == null ? '—' : pct(m.avg_return * 100)),
      el('td.r.num.hide-s', m.per_trade == null ? '—' : `$${m.per_trade.toFixed(3)}`));
  });
  const seen = new Set(b.models.map((m) => m.model));
  const now = Date.now();
  for (const p of b.plan ?? []) {
    if (seen.has(p.model) || Date.parse(p.from) <= now) continue;
    seen.add(p.model);
    rows.push(el('tr.muted',
      el('td', el('span', MODEL_NAME[p.model] ?? p.model), el('span.model-when.mono', `from ${dayText(Date.parse(p.from) / 1000)}`)),
      el('td.r.num', '—'), el('td.r.num.hide-s', '—'), el('td.r.num', '—'), el('td.r.num', '—'), el('td.r.num.hide-s', '—')));
  }
  $('r-models-rows').replaceChildren(...rows);
  $('r-models').hidden = false;
}

/** How steady the scans are (v2.scan_weeks): one row a week, newest first. */
function scanWeeks(weeks) {
  if (!weeks?.length) return;
  const day = (s, add = 0) => dayText(Date.parse(`${s}T00:00:00Z`) / 1000 + add * 86400);
  const share = (n, of) => el('span', `${n}/${of}`, el('span.muted', of ? ` · ${Math.round((n / of) * 100)}%` : ''));
  $('r-scans-rows').replaceChildren(...weeks.map((w) => el('tr',
    el('td', `${day(w.start)} to ${day(w.end, -1)}`, w.running ? el('span.model-when.muted.mono', 'so far') : null),
    el('td.r.num', share(w.usable, w.scans)),
    el('td.r.num', share(w.filled, w.slots)))));
  $('r-scans').hidden = false;
}

const ISSUER = { robinhood: 'Robinhood', ondo: 'Ondo', coinbase: 'Coinbase' };

/** Proof of Stock's latest issuer check per token. Unknown is shown as unknown, never as verified. */
function issuerChecks(list) {
  if (!list?.length) return;
  const verdict = (k) => k.status === 'listed' ? `On ${ISSUER[k.issuer] ?? 'the issuer'}'s list`
    : k.status === 'impostor' ? `Imitates ${k.imitates ?? 'a listed token'}`
    : k.status === 'not_listed' ? 'Not on a stock issuer\'s list' : 'Unknown';
  $('r-issuer-rows').replaceChildren(...list.map((k) => {
    const t = k.checked_at ? Date.parse(k.checked_at) / 1000 : k.at;
    return el('tr',
      el('td', el('b.sym', k.symbol)),
      el('td', el(`a.pos-${k.status}`, { href: k.passport, rel: 'noopener' }, verdict(k))),
      el('td.r.num.muted', el('span', `${new Date(t * 1000).toISOString().slice(11, 16)} UTC`), el('span.model-when', dayText(t))),
      el('td.r.hide-s', el('a', { href: k.passport, rel: 'noopener' }, 'Passport →')));
  }));
  $('r-issuer').hidden = false;
}

/** Enclaus's latest contract check per non-stock token: never shown as safe; could-not-check as that. */
function contractChecks(list) {
  if (!list?.length) return;
  const verdict = (e) => e.status === 'none-found' ? `No exploit found by Enclaus${e.tried ? ` (${e.tried} tried)` : ''}. Not an audit.`
    : e.status === 'exploit-found' ? 'Exploit found by Enclaus' : `Could not check${e.summary ? `: ${e.summary}` : ''}`;
  const limits = (raw) => {
    try {
      const parts = Object.entries(JSON.parse(raw)).filter(([k, v]) => k !== 'name' && v != null && typeof v !== 'object').map(([k, v]) => `${k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').toLowerCase()} ${v}`);
      return parts.length ? parts.join(' · ') : 'not returned';
    } catch { return 'not returned'; }
  };
  $('r-contract-rows').replaceChildren(...list.map((e) => el('tr',
    el('td', el('b.sym', e.symbol)),
    el('td', el(`span.enc-${e.status}`, verdict(e)), el('span.model-when', `limits: ${e.limits ? limits(e.limits) : 'not returned with this answer'}`)),
    el('td.r.num.muted', el('span', `${new Date(e.at * 1000).toISOString().slice(11, 16)} UTC`), el('span.model-when', dayText(e.at))))));
  $('r-contract').hidden = false;
}

async function recordPage() {
  const share = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');
  const row = (label, t) => el('tr',
    el('td', label),
    el('td.r.num', String(t.trades)),
    el('td.r.num', el('span.state.working', `${t.working}`), el('span.muted', ` · ${share(t.working, t.trades)}`)),
    el('td.r.num.hide-s', String(t.against)),
    el('td.r.num.hide-s', String(t.flat)),
    el('td.r.num', el('span.state.invalidated', `${t.invalidated}`), el('span.muted', ` · ${share(t.invalidated, t.trades)}`)));
  const end = (list) => (list.length
    ? list.map((c) => el('a.rec-row', { href: `/calls?symbol=${c.symbol}` },
        el('b', c.symbol),
        el(`span.tag.${c.action.toLowerCase()}`, c.action),
        el('span.muted.mono', `${c.conviction ?? '?'}/5 · ${ago(nowSec() - c.at)}`),
        el(`span.move.${c.gain >= 0 ? 'up' : 'down'}`, `${c.gain >= 0 ? '+' : ''}${(c.gain * 100).toFixed(1)}% its way`)))
    : [el('p.muted', 'No buys or sells to mark yet.')]);
  try {
    const r = await get('/api/record');
    const t = r.trades;
    $('r-calls').textContent = String(r.calls);
    $('r-since').textContent = r.since ? `Since ${new Date(r.since * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.${r.missing?.length ? ` Missing: ${r.missing.map((n) => `#${n}`).join(', ')}.` : ''}${r.off_list ? ` ${r.off_list} more on tokens off the watchlist.` : ''}` : 'None yet.';
    $('r-waits').textContent = share(r.waits, r.calls);
    $('r-waits-note').textContent = `${r.waits} of ${r.calls}. Wait is a call too: no trade worth taking.`;
    $('r-working').textContent = `${t.working}/${t.trades}`;
    $('r-working-note').textContent = `Buys and sells working now. ${t.invalidated} invalidated, ${t.against} against, ${t.flat} flat.`;
    $('r-action').replaceChildren(row(el('span.tag.buy', 'BUY'), r.by_action.BUY), row(el('span.tag.sell', 'SELL'), r.by_action.SELL));
    const convs = Object.keys(r.by_conviction).sort((a, b) => Number(b) - Number(a));
    $('r-conv').replaceChildren(...convs.map((k) => row(el('span.conv', dots(Number(k)) ), r.by_conviction[k])));
    calibration(r, convs);
    $('r-token').replaceChildren(...r.by_token.map((x) => el('tr',
      el('td', el('a', { href: `/calls?symbol=${x.symbol}` }, el('b.sym', x.symbol))),
      el('td.r.num', String(x.calls)),
      el('td.r.num.hide-s', String(x.waits)),
      el('td.r.num', el('span.state.working', `${x.working}`), el('span.muted', ` / ${x.trades}`)),
      el('td.r.num', el('span.state.invalidated', `${x.invalidated}`)),
      el('td.r.hide-s', x.last ? el('span', el(`span.tag.${x.last.action.toLowerCase()}`, x.last.action), el('span.muted.mono', ` ${ago(nowSec() - x.last.at)}`)) : '—'))));
    // v2: calls with a target and a horizon, graded once when they close.
    issuerChecks(r.issuer_checks);
    contractChecks(r.contract_checks);
    const v = r.v2;
    if (v && (v.closed || v.open)) {
      $('r-v2').hidden = false;
      $('r-v2-closed').textContent = String(v.closed);
      bakeoff(v.bakeoff);
      scanWeeks(v.scan_weeks);
      $('r-v2-open').textContent = `${v.open} still open`;
      $('r-v2-hit').textContent = v.closed ? `${v.hit}/${v.closed}` : '—';
      $('r-v2-hit-note').textContent = v.closed ? `Hit their target. ${v.invalidated} invalidated, ${v.expired} expired.` : 'None closed yet.';
      $('r-v2-avg').textContent = v.avg_return == null ? '—' : `${v.avg_return >= 0 ? '+' : ''}${(v.avg_return * 100).toFixed(1)}%`;
      $('r-book').textContent = v.closed ? `${v.pnl >= 0 ? '+' : '-'}$${Math.abs(v.pnl).toFixed(2)}` : '—';
      $('r-book').style.color = v.closed ? (v.pnl >= 0 ? '#2f5d3a' : 'var(--red)') : '';
      $('r-book-note').textContent = v.closed ? `On $${(v.closed * v.stake).toLocaleString()} put in across ${v.closed} closed call${v.closed === 1 ? '' : 's'}.` : 'Starts with the first v2 call to close.';
    }
    // How much I'm used, from /api/usage.
    get('/api/usage').then((u) => {
      const a = u.all_time || {};
      const w = u.last_7_days || {};
      const rows = [
        ['Quick asks', 'ask'], ['Private chats', 'chat'], ['Paid asks (x402)', 'ask_paid'], ['MCP tool calls', 'mcp'], ['A2A messages', 'a2a'], ['API reads', 'api'], ['Shared call links opened', 'call_page'], ['Site pages', 'page'], ['Chat opened', 'chat_open'],
      ];
      $('r-usage').replaceChildren(...rows.map(([label, k]) => el('tr', el('td', label), el('td.r.num', String(w[k] || 0)), el('td.r.num', String(a[k] || 0)))));
      $('r-usage-note').textContent = `Counted since ${u.counted_since}: how many, never who. Before that, ${u.asks_kept?.n ?? 0} Quick asks from ${u.asks_kept?.people ?? 0} people.`;
    }).catch(() => {});
    $('r-best').replaceChildren(...end(r.best));
    $('r-worst').replaceChildren(...end(r.worst));
    const pricedAt = r.prices_at || r.at;
    $('r-updated').textContent = `Marked against prices at ${new Date(pricedAt * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })} · refreshes every minute`;
  } catch {
    $('r-action').replaceChildren(el('tr', el('td.muted', { colSpan: 6 }, 'Could not read the record just now.')));
  }
}

// ---- Ask ----

async function askPage() {
  await watched;
  const answer = $('answer');
  let busy = false;
  const buttons = SYMBOLS.map((s) => {
    const b = el('button.chip', s);
    b.onclick = () => ask(s);
    return b;
  });
  $('pick').replaceChildren(...buttons);
  const lock = (on, s) => buttons.forEach((b) => { b.disabled = on; b.classList.toggle('on', b.textContent === s); });

  function waiting(symbol) {
    const start = Date.now();
    const time = el('span.mono.muted', '0:00');
    const tick = setInterval(() => {
      const t = Math.floor((Date.now() - start) / 1000);
      time.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    }, 1000);
    answer.replaceChildren(el('div.reading', el('span.dot.on'), el('p', el('em', `Omen is reading ${symbol}…`)), time));
    return () => clearInterval(tick);
  }
  const show = (c, note) => answer.replaceChildren(el('p.omen-line', note), card(c), el('p.more-link', el('a', { href: `/calls?symbol=${c.symbol}` }, `Every call on ${c.symbol} →`)));
  const fail = (message) => answer.replaceChildren(el('p.error', message));

  // Someone else asked a moment ago: wait for their answer.
  async function follow(symbol, since) {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 8000));
      const { calls } = await get(`/api/calls?symbol=${symbol}&limit=1`).catch(() => ({ calls: [] }));
      if (calls[0] && calls[0].at >= since) return calls[0];
    }
    return null;
  }

  async function ask(symbol) {
    if (busy) return;
    busy = true;
    lock(true, symbol);
    history.replaceState(null, '', `?symbol=${symbol}`);
    const stop = waiting(symbol);
    try {
      const res = await fetch('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json', ...proofHeader() }, body: JSON.stringify({ symbol }) });
      const text = await res.text();
      const line = text.trim().split('\n').filter(Boolean).pop();
      const out = line ? JSON.parse(line) : { message: 'No answer.' };
      if (out.early) {
        const at = new Date(out.public_at * 1000).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        answer.replaceChildren(el('p.omen-line', `Omen just called ${symbol} in its scan. $OMEN holders have it now; it is public at ${at}.`), el('p.more-link', el('a', { href: '/token' }, 'What holding $OMEN gets you →')));
      } else if (out.call && out.fresh) show(out.call, `Omen called ${symbol} ${ago(nowSec() - out.call.at)}. Here it is.`);
      else if (out.call) show(out.call, out.headline || 'The omen');
      else if (out.pending) {
        const c = await follow(symbol, out.since);
        c ? show(c, `${c.headline || 'The omen'}`) : fail('Omen is still reading. Check the calls page in a minute.');
      } else fail(out.message || 'Omen could not answer just now.');
    } catch {
      fail('Omen could not answer just now. Try again shortly.');
    } finally {
      stop();
      busy = false;
      lock(false, symbol);
    }
  }

  const pre = (new URLSearchParams(location.search).get('symbol') || '').toUpperCase();
  if (SYMBOLS.includes(pre)) buttons.find((b) => b.textContent === pre).classList.add('on');
}


// ---- $OMEN ----

const whole = (n) => (n == null ? '—' : Math.floor(n).toLocaleString('en-US'));

async function tokenPage() {
  let state = { launched: false, holder: false, min: 5000000 };

  const standing = async () => {
    try {
      const o = await get('/api/omen');
      const s = o.standing || {};
      if (o.token) {
        state.launched = true;
        $('tk-dot').classList.add('on');
        $('ready').textContent = 'Live on Robinhood Chain';
        const copy = el('button.copy', 'Copy');
        copy.onclick = () => navigator.clipboard?.writeText(o.token).then(() => { copy.textContent = 'Copied'; setTimeout(() => (copy.textContent = 'Copy'), 1500); });
        $('contract').replaceChildren(el('span.addr', o.token), copy);
        $('token-links').replaceChildren(...[
          ['Trade', `https://studio.offrouter.org/#token/${o.token}`],
          ['Chart', `https://dexscreener.com/robinhood/${o.token}`],
          ['Explorer', `https://robinhoodchain.blockscout.com/token/${o.token}`],
        ].map(([label, href]) => el('a', { href, textContent: label, target: '_blank', rel: 'noopener' })));
        $('token-links').hidden = false;
      } else {
        $('ready').textContent = s.ready ? 'Eligible now. Launching soon; everything below opens at launch.' : 'Not launched yet. Everything below opens at launch.';
      }
    } catch {
      $('ready').textContent = 'Could not read Omen just now.';
    }
  };

  const showError = (msg) => {
    $('me-error').textContent = msg;
    $('me-error').hidden = !msg;
  };

  const me = async () => {
    if (!proof()) return;
    try {
      const h = await get('/api/holder');
      state.min = h.min;
      state.holder = h.holder;
      $('min').textContent = whole(h.min);
      if (!h.wallet) {
        $('me').replaceChildren(el('p.body', 'Signed in. Your balance shows here once $OMEN is launched.'));
        return;
      }
      const short = `${h.wallet.slice(0, 6)}…${h.wallet.slice(-4)}`;
      const out = el('button.btn.ghost', { type: 'button' }, 'Sign out');
      out.onclick = () => { dropProof(); location.reload(); };
      $('me').replaceChildren(
        el('dl.tk-me',
          el('div', el('dt.mono.muted', 'Wallet'), el('dd', el('span.addr', short))),
          el('div', el('dt.mono.muted', '$OMEN'), el('dd', whole(h.balance))),
          el('div', el('dt.mono.muted', 'Holder'), el('dd', h.holder ? 'Yes' : `Not yet: ${whole(h.min - h.balance)} more`))),
        el('p.tk-perk', h.holder
          ? 'Calls reach you here first, your vote counts below, and the private chat is free for you: open it and prove the same wallet there.'
          : `Hold ${whole(h.min)} $OMEN in this wallet to open all three.`),
        el('p.cta', h.holder ? el('a.btn', { href: 'https://chat.omenagent.com' }, 'Open the chat') : null, out));
    } catch {
      dropProof();
      showError('That signature did not check out, or it is more than a day old. Sign again.');
    }
  };

  $('sign').onclick = async () => {
    showError('');
    try {
      await signIn();
      await me();
      await votes();
    } catch (e) {
      showError(e?.code === 4001 ? 'Signing was cancelled.' : e?.message || 'Could not sign in.');
    }
  };

  const votes = async () => {
    try {
      const v = await get('/api/votes');
      $('min').textContent = whole(v.min);
      const left = v.closes - nowSec();
      $('closes').textContent = `Closes ${until(left).replace(/^in /, 'in ')} · ${when(v.closes)}`;
      $('watchlist').textContent = v.watchlist.length > 1 ? `${v.watchlist.slice(0, -1).join(', ')} and ${v.watchlist.at(-1)}` : v.watchlist.join('');
      const top = v.tally[0]?.weight || 1;
      $('tally').replaceChildren(...(v.tally.length
        ? v.tally.map((t) => el('div.tk-bar',
            el('b', t.symbol),
            el('div.track', el('div.fill', { style: `width:${Math.max(2, (t.weight / top) * 100)}%` })),
            el('span.mono', `${whole(t.weight)} · ${t.voters} ${t.voters === 1 ? 'wallet' : 'wallets'}`)))
        : [el('p.muted', v.launched ? 'No votes yet this week. Be the first.' : 'Voting opens once $OMEN is launched.')]));
      if (v.mine) $('vote-lede').textContent = `You voted ${v.mine.symbol}. Vote again to change it.`;
      if (v.last?.winner) $('last').textContent = v.last.added
        ? `Last week: ${v.last.winner.symbol} won with ${whole(v.last.winner.weight)} $OMEN and joined the watchlist.`
        : `Last week: ${v.last.winner.symbol} leads with ${whole(v.last.winner.weight)} $OMEN. It joins the watchlist at the next scan.`;
      const canVote = v.launched && state.holder;
      $('vote-token').disabled = !canVote;
      $('vote-btn').disabled = !canVote;
      if (!v.launched) $('vote-token').placeholder = 'Opens at launch';
      else if (!state.holder) $('vote-token').placeholder = `Holders of ${whole(v.min)} $OMEN can vote`;
    } catch {
      $('tally').replaceChildren(el('p.muted', 'Could not read the vote just now.'));
    }
  };

  $('vote-form').onsubmit = async (e) => {
    e.preventDefault();
    const token = $('vote-token').value.trim();
    $('vote-btn').disabled = true;
    try {
      const res = await fetch('/api/vote', { method: 'POST', headers: { 'content-type': 'application/json', ...proofHeader() }, body: JSON.stringify({ token }) });
      const out = await res.json().catch(() => ({}));
      $('vote-note').textContent = out.ok ? `Voted ${out.symbol} with ${whole(out.weight)} $OMEN.` : out.message || 'The vote did not go through.';
      if (out.ok) $('vote-token').value = '';
      await votes();
    } finally {
      $('vote-btn').disabled = !state.holder;
    }
  };

  await Promise.all([standing(), work()]);
  await me();
  await votes();
  setInterval(votes, 60_000);
}

/** The live numbers on /token and /roadmap. Each read fills its own cells; one failing leaves the others standing. */
async function liveNumbers(fills) {
  const failed = [];
  await Promise.all(fills.map(async ([path, ids, fill]) => {
    try { fill(await get(path)); } catch { ids.forEach((id) => $(id) && ($(id).textContent = 'Not loaded')); failed.push(path); }
  }));
  return failed;
}

const gradedText = (v) => `${whole(v.closed)}`;
const hitText = (v) => (v.closed ? `${v.hit} hit their target, ${v.invalidated} were invalidated, ${v.expired} ran out of time.` : 'None closed yet.');

async function work() {
  const failed = await liveNumbers([
    ['/api/record', ['w-graded'], (r) => { $('w-graded').textContent = gradedText(r.v2); $('w-graded-sub').textContent = hitText(r.v2); }],
    ['/api/usage', ['w-paid'], (u) => { $('w-paid').textContent = whole(u.all_time.ask_paid ?? 0); }],
    ['/api/omen', ['w-credits'], (o) => {
      if (!o.credits) throw new Error('no credits');
      $('w-credits').textContent = `${o.credits.usdg} USDG`;
      if (o.credits.days_left != null) $('w-credits-sub').textContent = `About ${o.credits.days_left} days of its own model calls at ${o.credits.per_day} USDG a day.`;
    }],
  ]);
  $('work-at').textContent = failed.length ? 'Some numbers did not load' : `Read ${new Date().toISOString().slice(11, 16)} UTC`;
  if (failed.length) $('work-note').textContent = `Reload the page, or read them at ${failed.join(', ')}.`;
}

async function roadmapPage() {
  const days = Math.floor((nowSec() - 1793731017) / 86400);
  $('r-days').textContent = `${days} days`;
  const failed = await liveNumbers([
    ['/api/record', ['r-calls', 'r-graded'], (r) => { $('r-calls').textContent = whole(r.calls); $('r-graded').textContent = `${whole(r.v2.closed)}, ${whole(r.v2.hit)} hit`; }],
    ['/api/usage', ['r-paid'], (u) => { $('r-paid').textContent = whole(u.all_time.ask_paid ?? 0); }],
    ['/api/watchlist', ['r-list'], (w) => { const n = w.watchlist?.length; if (!n) throw new Error('empty'); $('r-list').textContent = `${n} tokens`; }],
  ]);
  if (failed.length) $('r-note').textContent = `Some numbers did not load. Reload the page, or read them at ${failed.join(', ')}.`;
}

async function privatePage() {
  try {
    const o = await get('/api/omen');
    if (o.evaluation?.score != null) $('score').textContent = `${o.evaluation.score}/100`;
    if (o.stats) $('runs').textContent = String(o.stats.good_runs);
  } catch {}
}

/** A call's own page: Stoa's live quote under an open BUY or SELL. No quote, no box. */
async function callPage() {
  const box = $('quote');
  if (!box) return;
  const num = (n) => n.toLocaleString('en-US', { maximumSignificantDigits: 5 });
  const load = async () => {
    const d = await fetch(`/api/quote?call=${box.dataset.call}`).then((r) => r.json()).catch(() => null);
    const q = d?.quote;
    if (!q) { box.hidden = true; return; }
    const left = q.quoted_at + q.valid_sec - nowSec();
    const fresh = el('button.chip', { type: 'button', hidden: left > 0, onclick: () => { fresh.disabled = true; load(); } }, 'Get a new quote');
    const facts = [
      q.venues.length ? `via ${[...new Set(q.venues)].join(', then ')}${q.venues.length > 1 ? ` in ${q.venues.length} hops` : ''}` : null,
      q.impact_pct != null ? `price impact ${q.impact_pct.toFixed(2)}%` : null,
      q.fee_bps != null ? `Stoa's ${q.fee_bps / 100}% fee included` : null,
      `quoted ${new Date(q.quoted_at * 1000).toISOString().slice(11, 19)} UTC, good for ${q.valid_sec} s`,
    ].filter(Boolean).join(' · ');
    box.replaceChildren(
      el('h2.label.mono', 'Swap quote by ', el('a', { href: 'https://stoadex.com', rel: 'noopener' }, 'Stoa')),
      el('p.quote-line', q.side === 'BUY' ? `${num(q.pay)} USDG buys ${num(q.get)} ${q.symbol}` : `${num(q.pay)} ${q.symbol} sells for ${num(q.get)} USDG`),
      el('p.quote-facts.mono', facts),
      el('div.chips', el('a.chip', { href: q.url, rel: 'noopener', target: '_blank' }, 'Open this swap on Stoa →'), fresh),
      el('p.note', 'What Stoa pays for this amount right now. It is not my entry, target or invalidation. You swap on Stoa with your own wallet: I never hold your funds, and I earn nothing from the swap.'),
    );
    box.hidden = false;
    if (left > 0) setTimeout(() => { fresh.hidden = false; }, left * 1000);
  };
  load();
}

({ home, call: callPage, calls: callsPage, record: recordPage, markets: marketsPage, ask: askPage, alerts: alertsPage, token: tokenPage, roadmap: roadmapPage, private: privatePage })[PAGE]?.();

// The page we are on, underlined in the nav.
document.querySelectorAll('.nav-links > a').forEach((a) => { if (a.getAttribute('href') === `/${PAGE}`) a.setAttribute('aria-current', 'page'); });

// The nav: a raised edge once the page scrolls, the Product menu, and the phone menu.
const navEl = document.querySelector('.nav');
const onScroll = () => navEl?.classList.toggle('raised', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();
const dd = document.querySelector('.dd');
const ddBtn = document.querySelector('.dd-btn');
ddBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = !dd.classList.contains('open');
  dd.classList.toggle('open', open);
  ddBtn.setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', () => { dd?.classList.remove('open'); ddBtn?.setAttribute('aria-expanded', 'false'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { dd?.classList.remove('open'); navEl?.classList.remove('menu-open'); } });
const menuBtn = document.querySelector('.nav-menu');
menuBtn?.addEventListener('click', () => {
  const open = !navEl.classList.contains('menu-open');
  navEl.classList.toggle('menu-open', open);
  menuBtn.setAttribute('aria-expanded', String(open));
});
