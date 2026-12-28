export function validateBook(book) {
  if (!book || !Number.isSafeInteger(book.at) || !Array.isArray(book.calls) ||
      !Array.isArray(book.symbols) || !Array.isArray(book.stocks)) throw Error('Missing history');
  const ids = new Set();
  const symbols = new Set(book.symbols);
  for (const c of book.calls) {
    const closed = c.closed_at !== null;
    if (!Number.isSafeInteger(c.id) || ids.has(c.id) || !symbols.has(c.symbol) ||
        !Number.isSafeInteger(c.at) || c.at > book.at || !['BUY', 'SELL'].includes(c.action) ||
        !Number.isFinite(c.price) || c.price <= 0 ||
        (closed && (!Number.isSafeInteger(c.closed_at) || c.closed_at < c.at ||
          !Number.isFinite(c.close_price) || c.close_price <= 0 ||
          !['hit', 'expired', 'invalidated'].includes(c.outcome))) ||
        (!closed && (c.close_price !== null || c.outcome !== null))) throw Error('Incomplete call');
    ids.add(c.id);
  }
  book.calls.sort((a,b) => a.at - b.at || a.id - b.id);
  return book;
}

export function replay(book, rules) {
  const positions = new Map();
  const decisions = [];
  const closes = [];
  let overlap = 0, open = 0;
  for (const c of book.calls) {
    let skip = '';
    const prior = positions.get(c.symbol);
    if (rules.asset === 'stocks' ? !book.stocks.includes(c.symbol) : rules.asset !== 'all' && c.symbol !== rules.asset) {
      skip = 'Outside watchlist';
    } else if (rules.side !== 'both' && c.action !== rules.side) {
      skip = 'Direction excluded';
    } else if ((c.conviction ?? 0) < rules.level) {
      skip = c.conviction == null ? 'Unrated call' : 'Below minimum conviction';
    } else if (rules.limit === 'single' && prior && (prior.closed_at === null || prior.closed_at > c.at)) {
      skip = 'Still holding #' + prior.id;
      overlap++;
    }
    const row = { call: c, status: 'skipped', reason: skip, pnl: null };
    if (!skip) {
      positions.set(c.symbol, c);
      if (c.closed_at === null) {
        row.status = 'open';
        row.reason = 'Open';
        open++;
      } else {
        const move = (c.close_price - c.price) / c.price;
        row.status = 'closed';
        row.reason = { hit: 'Target hit', invalidated: 'Invalidated', expired: 'Expired' }[c.outcome];
        row.pnl = rules.size * ((c.action === 'BUY' ? move : -move) - rules.fee / 100);
        closes.push(row);
      }
    }
    decisions.push(row);
  }
  const curve = [];
  let pnl = 0;
  // Positions can close out of order. A single scan can close several at the same time.
  for (const row of closes.sort((a,b) => a.call.closed_at - b.call.closed_at || a.call.id - b.call.id)) {
    pnl += row.pnl;
    const at = row.call.closed_at;
    if (curve.at(-1)?.at === at) curve.at(-1).pnl = pnl;
    else curve.push({ at, pnl });
  }
  return { decisions, curve, pnl, closed: closes.length, open, overlap, skipped: decisions.length - open - closes.length };
}

export function decisionCsv(result, rules, at) {
  const rows = [['snapshot_utc','asset_filter','side_filter','position_rule','minimum_conviction','usd_per_call','round_trip_percent',
    'call_id','time_utc','symbol','action','conviction','source','call_price','recorded_close_utc','recorded_close_price',
    'corrected_on','status','reason','rule_pnl_usd']];
  const iso = seconds => new Date(seconds * 1000).toISOString();
  for (const { call: c, status, reason, pnl } of result.decisions) {
    rows.push([iso(at), rules.asset, rules.side, rules.limit, rules.level, rules.size, rules.fee, c.id, iso(c.at), c.symbol,
      c.action, c.conviction, c.source, c.price, c.closed_at == null ? '' : iso(c.closed_at), c.close_price,
      c.corrected, status, reason, pnl == null ? '' : Number(pnl.toFixed(10))]);
  }
  const cell = v => {
    const s = typeof v === 'string' && /^[=+@\-\t\r]/.test(v) ? "'" + v : String(v ?? '');
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return rows.map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
