import { validateBook, replay, decisionCsv } from './replay-engine.js';

const byId = id => document.getElementById(id);
const form = byId('controls');
const filter = byId('filter');
const pageSize = 12;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const cash = v => {
  const cents = Math.round(v * 100);
  return (cents < 0 ? '−' : cents > 0 ? '+' : '') + '$' + (Math.abs(cents) / 100).toFixed(2);
};
let book, rules, baseline, selected, rows, visible;

// At most one count per action per page, without selections, token names or an identifier.
const counted = new Set();
function countOnce(event) {
  if (counted.has(event)) return;
  counted.add(event);
  fetch('/api/replay/event?event=' + event, {
    method: 'POST', credentials: 'omit', referrerPolicy: 'origin', keepalive: true,
  }).catch(() => {});
}

function draw() {
  if (!book?.calls.length || !selected) return;
  const width = Math.max(280, Math.round(byId('chart').clientWidth));
  const height = width < 520 ? 200 : 254;
  const from = book.calls[0].at, until = Math.max(from + 1, book.at);
  let low = 0, high = 0;
  for (const {curve} of [baseline, selected]) {
    for (const p of curve) { low = Math.min(low, p.pnl); high = Math.max(high, p.pnl); }
  }
  const unit = Math.max(0.01, (high - low) / 4);
  const power = 10 ** Math.floor(Math.log10(unit));
  const step = [1,2,2.5,5,10].map(n => n * power).find(n => n >= unit);
  const min = Math.floor(low / step), max = Math.ceil(high / step) || (min === 0 ? 1 : 0);
  const label = i => (i < 0 ? '−' : '') + '$' + Number(Math.abs(i * step).toFixed(3));
  const left = Math.max(49, Math.max(label(min).length, label(max).length) * 7 + 12);
  const x = t => (left + (t - from) / (until - from) * (width - left - 8)).toFixed(1);
  const y = value => (12 + (max - value / step) / (max - min) * (height - 44)).toFixed(2);
  let svg = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Cumulative closed P&amp;L. All calls ${cash(baseline.pnl)}, your rules ${cash(selected.pnl)}.">`;
  for (let i = min; i <= max; i++) {
    const yy = y(i * step);
    svg += `<path stroke="var(--${i ? 'line' : 'muted'})" d="M${left} ${yy}H${width-8}"/><text x="${left-9}" y="${+yy+4}" text-anchor="end">${label(i)}</text>`;
  }
  const ticks = until - from < 86400 ? 1 : Math.min(Math.floor((until-from)/86400), width < 350 ? 2 : 4);
  for (let i = 0; i <= ticks; i++) {
    const t = from + (until-from)*i/ticks;
    const fmt = until - from < 86400 ? clock : day;
    svg += `<text x="${x(t)}" y="${height-5}" text-anchor="${i === 0 ? 'start' : i === ticks ? 'end' : 'middle'}">${fmt.format(t*1000)}</text>`;
  }
  for (const series of [baseline, selected]) {
    const color = series === selected ? 'var(--red)' : 'var(--ink)';
    const path = series.curve.map(p => `H${x(p.at)}V${y(p.pnl)}`).join('');
    svg += `<path fill="none" stroke="${color}" stroke-width="${series === selected ? 2.4 : 1.6}" ${series === baseline ? 'stroke-dasharray="5 3"' : ''} d="M${left} ${y(0)}${path}H${width-8}"/><circle cx="${width-8}" cy="${y(series.pnl)}" r="3.5" fill="${color}"/>`;
  }
  byId('chart').innerHTML = svg + '</svg>';
}

function showMore() {
  const ledger = byId('ledger');
  const next = rows.slice(visible, visible + pageSize);
  for (const { call: c, status, reason, pnl } of next) {
    const tr = ledger.insertRow();
    const a = document.createElement('a');
    a.href = '/c/' + c.id;
    a.textContent = '#' + c.id;
    a.target = '_blank';
    a.rel = 'noopener';
    tr.insertCell().append(a);
    const time = tr.insertCell();
    time.textContent = day.format(c.at * 1000) + ', ' + clock.format(c.at * 1000);
    time.title = new Date(c.at * 1000).toISOString();
    tr.insertCell().textContent = c.action + ' ' + c.symbol + ' · ' + (c.conviction == null ? 'unrated' : c.conviction + '/5');
    tr.insertCell().textContent = (status === 'skipped' ? 'Skipped · ' : '') + reason + (c.corrected ? ' · Corrected ' + c.corrected : '');
    tr.insertCell().textContent = pnl == null ? '' : cash(pnl);
  }
  visible += next.length;
  byId('more').hidden = visible >= rows.length;
  byId('count').textContent = rows.length ? `Showing ${visible} of ${rows.length} · Newest first` : 'No calls in this view. Change the filter or reset your rules.';
}

function history() {
  rows = selected.decisions.filter(r => filter.value === 'all' || filter.value === r.status).reverse();
  visible = 0;
  byId('ledger').replaceChildren();
  showMore();
}

function summary(name, result) {
  return `<div><span class="mono">${name}</span><div class="rp-value">${cash(result.pnl)}</div><small>${result.closed} closed · ${result.open} open</small></div>`;
}

function update() {
  rules = Object.fromEntries(new FormData(form));
  for (const key of ['level','size','fee']) rules[key] = Number(rules[key]);
  baseline = replay(book, { ...rules, asset: 'all', side: 'both', limit: 'repeat', level: 0 });
  selected = replay(book, rules);
  byId('results').innerHTML = summary('All calls', baseline) + summary('Your rules', selected);
  const { skipped, overlap, open, closed, pnl } = selected;
  byId('skips').textContent = skipped ? `${skipped} ${skipped === 1 ? 'call' : 'calls'} skipped.` : 'You took every call.';
  byId('reason').textContent = !open && !closed ? 'No calls match. Lower the minimum conviction or widen the watchlist.'
    : !skipped ? 'Both lines follow the same calls.'
    : overlap === skipped ? 'Each skipped call came in while a position on the same token was open.'
    : !overlap ? 'Your filters excluded these calls. See the reasons below.'
    : `${overlap} overlapped an open position. Your filters excluded the other ${skipped - overlap}.`;
  byId('assumptions').textContent = `Closed P&L · $${rules.size} per call · ${rules.fee}% round trip · Paper only`;
  byId('nearby').textContent = `Your rules · ${cash(pnl)} · ${closed} closed`;
  draw();
  history();
}

function download() {
  countOnce('csv');
  const blob = new Blob([decisionCsv(selected, rules, book.at)], {type:'text/csv;charset=utf-8'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'omen-replay-' + new Date(book.at*1000).toISOString().slice(0,10) + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

async function load() {
  byId('notice').textContent = 'Reading the public record…';
  byId('retry').hidden = true;
  try {
    const response = await fetch('/api/replay', { cache:'no-cache', signal:AbortSignal.timeout(15000) });
    if (!response.ok) throw Error('History unavailable');
    book = validateBook(await response.json());
    if (!book.calls.length) {
      byId('notice').textContent = 'No public v2 calls yet. Check again after the next scan.';
      byId('retry').hidden = false;
      return;
    }
    const asset = form.elements.asset;
    asset.length = 2;
    for (const symbol of book.symbols.slice().sort()) asset.add(new Option(symbol, symbol));
    const requested = new URLSearchParams(location.search).get('symbol')?.toUpperCase();
    if (book.symbols.includes(requested)) asset.value = requested;
    if (location.hash === '#from-lab') {
      const draft = JSON.parse(sessionStorage.getItem('omen.lab.draft') || 'null');
      for (const [k,v] of Object.entries(draft?.rules || {})) {
        const select = form.elements.namedItem(k);
        if (select && [...select.options].some(o=>o.value===String(v))) select.value=v;
      }
    }
    byId('notice').textContent = requested && !book.symbols.includes(requested) ? 'That token is outside the watchlist. Showing all tokens.' : '';
    byId('range').textContent = date.format(book.calls[0].at * 1000) + ' to ' + date.format(book.at * 1000);
    byId('stamp').textContent = `Public record · ${clock.format(book.at * 1000)} UTC · ${book.calls.length} calls`;
    byId('book').hidden = false;
    update();
    countOnce('open');
  } catch {
    byId('book').hidden = true;
    byId('notice').textContent = 'Could not load the full public record. Try again in a moment.';
    byId('retry').hidden = false;
  }
}

form.onchange = () => { update(); countOnce('edit'); };
form.onreset = () => {
  filter.value = 'all';
  byId('notice').textContent = '';
  if (location.search) window.history.replaceState(null, '', location.pathname);
  setTimeout(update, 0);
};
filter.onchange = () => { history(); countOnce('inspect'); };
byId('more').onclick = () => { showMore(); countOnce('inspect'); };
byId('ledger').onclick = e => { if (e.target.closest('a')) countOnce('inspect'); };
byId('retry').onclick = load;
byId('download').onclick = download;
byId('use-lab').onclick = () => toLab('#draft');
byId('refine').onclick = () => toLab('#refine');
function toLab(hash) {
  try {
    const back = location.hash === '#from-lab' && JSON.parse(sessionStorage.getItem('omen.lab.draft') || 'null');
    sessionStorage.setItem('omen.lab.draft', JSON.stringify({name:back?.name || '', rules}));
    location.assign('/lab'+hash);
  } catch {
    byId('nearby').textContent = 'Enable browser storage to transfer rules.';
    byId('nearby').parentElement.style.display='block';
  }
}
byId('up').onclick = () => byId('results').scrollIntoView();
new ResizeObserver(draw).observe(byId('chart'));
load();
