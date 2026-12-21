// Alerts: a notification when a scan calls BUY or SELL, and another when that
// call closes. $OMEN holders who linked a wallet hear of a call as soon as the
// scan is in; everyone else when it opens, 30 minutes later (worker.ts, HELD).
// Only scheduled calls: one made for somebody who asked is theirs.

import type { Sent, Sub } from './push';

/** One Worker run sends to all of them, so the list has a ceiling. */
export const MAX_SUBS = 800;
/** Older news than this is not sent: the Worker was down, and it would read as new. */
const LATE_SEC = 3600;
export const CODE_SEC = 600;
/** Drop a browser after this many failures in a row. */
const MAX_FAILS = 20;

export type SubRow = Sub & { symbols: string | null; wallet: string | null; early_upto: number; fails: number; at: number };
type Called = { id: number; at: number; symbol: string; action: string; conviction: number | null; price: number; entry_lo: number | null; entry_hi: number | null; target: number | null; invalidation: number | null; horizon_sec: number | null; opens: number; closed_at: number | null; outcome: string | null; close_price: number | null };
export type Note = { title: string; body: string; url: string; tag: string };

const num = (n: number) => (n >= 1 ? String(Number(n.toFixed(2))) : n.toPrecision(3));
const ENDED: Record<string, string> = { hit: 'hit its target', invalidated: 'broke its level', expired: 'ran out of time' };
const gain = (c: Called) => ((c.close_price! - c.price) / c.price) * (c.action === 'SELL' ? -100 : 100);
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
const name = (c: Called) => `${c.action} ${c.symbol}${c.conviction ? ` ${c.conviction}/5` : ''}`;

/** New calls from one scan, as one notification. */
export function callNote(calls: Called[], early: boolean): Note {
  const first = early ? ' For holders first, public 30 min after the scan.' : '';
  const id = Math.max(...calls.map((c) => c.id));
  if (calls.length === 1) {
    const c = calls[0];
    const levels = [
      c.entry_lo != null && c.entry_hi != null ? `Entry ${num(c.entry_lo)} to ${num(c.entry_hi)}` : null,
      c.target != null ? `target ${num(c.target)}` : null,
      c.invalidation != null ? `wrong at ${num(c.invalidation)}` : null,
      c.horizon_sec ? `${Math.round(c.horizon_sec / 3600)}h` : null,
    ].filter(Boolean).join(', ');
    return { title: name(c), body: `${levels ? `${levels}.` : `Called at ${num(c.price)}.`}${first}`, url: early ? '/calls' : `/c/${c.id}`, tag: `call-${id}` };
  }
  return { title: `${calls.length} new calls`, body: `${calls.map(name).join(', ')}.${first}`, url: '/calls', tag: `call-${id}` };
}

/** Calls that closed, hits and misses alike. */
export function closeNote(calls: Called[]): Note {
  const id = Math.max(...calls.map((c) => c.id));
  if (calls.length === 1) {
    const c = calls[0];
    return { title: `${c.action} ${c.symbol} ${ENDED[c.outcome!]}`, body: `Called at ${num(c.price)}, closed at ${num(c.close_price!)}: ${signed(gain(c))} before fees.`, url: `/c/${c.id}`, tag: `close-${id}` };
  }
  return { title: `${calls.length} calls closed`, body: `${calls.map((c) => `${c.action} ${c.symbol} ${ENDED[c.outcome!]}, ${signed(gain(c))}`).join('. ')}. Before fees.`, url: '/record', tag: `close-${id}` };
}

type Deps = {
  db: D1Database;
  push: (sub: Sub, message: object, ttl: number) => Promise<Sent>;
  /** Which of these wallets hold enough $OMEN right now. */
  holders: (wallets: string[]) => Promise<Set<string>>;
  now: number;
  earlySec: number;
};

/** Say what is new. Safe to run twice at once: each call is claimed in alerts_sent by one run only. */
export async function sendAlerts({ db, push, holders, now, earlySec }: Deps): Promise<string> {
  const { results: subs } = await db.prepare('SELECT * FROM push_subs LIMIT ?').bind(MAX_SUBS).all<SubRow>();
  if (!subs.length) return 'nobody to tell';
  const { results: calls } = await db.prepare(
    `SELECT id, at, symbol, action, conviction, price, entry_lo, entry_hi, target, invalidation, horizon_sec, closed_at, outcome, close_price, COALESCE(public_at, at + ?) AS opens
     FROM calls WHERE source = 'scan' AND action != 'WAIT' AND price IS NOT NULL AND (at > ? OR closed_at > ?) ORDER BY id`,
  ).bind(earlySec, now - earlySec - LATE_SEC, now - earlySec - LATE_SEC).all<Called>();
  // The same edge as HELD in worker.ts: at the very second it opens, a call is still held.
  const held = calls.filter((c) => c.opens >= now && c.closed_at == null);
  const open = calls.filter((c) => c.opens < now && c.opens > now - LATE_SEC && c.closed_at == null);
  const told = (c: Called) => Math.max(c.closed_at!, c.opens);
  const closed = calls.filter((c) => c.closed_at != null && c.close_price != null && c.outcome! in ENDED && c.opens < now && told(c) > now - LATE_SEC);

  // Read the wallets before claiming anything: if the chain cannot be reached, the next run tries again.
  const wallets = held.length ? [...new Set(subs.map((s) => s.wallet).filter((w): w is string => !!w))] : [];
  const holding = wallets.length ? await holders(wallets) : new Set<string>();

  const claim = async (kind: string, list: Called[]) => {
    const mine: Called[] = [];
    for (const c of list) {
      const r = await db.prepare('INSERT OR IGNORE INTO alerts_sent (call_id, kind, at) VALUES (?, ?, ?)').bind(c.id, kind, now).run();
      if (r.meta.changes) mine.push(c);
    }
    return mine;
  };
  const early = holding.size ? await claim('early', held) : [];
  const fresh = await claim('open', open);
  const done = await claim('close', closed);
  if (!early.length && !fresh.length && !done.length) return 'nothing new';

  const after: D1PreparedStatement[] = [];
  let sent = 0, gone = 0, failed = 0;
  const tell = async (s: SubRow) => {
    const picked = s.symbols ? new Set(JSON.parse(s.symbols) as string[]) : null;
    const wants = (c: Called) => !picked || picked.has(c.symbol);
    const mineEarly = s.wallet && holding.has(s.wallet) ? early.filter(wants) : [];
    const notes: { note: Note; upto?: number }[] = [];
    if (mineEarly.length) notes.push({ note: callNote(mineEarly, true), upto: Math.max(...mineEarly.map((c) => c.id)) });
    // Nothing from before they signed up, and nothing they already heard early.
    const mineOpen = fresh.filter((c) => wants(c) && c.opens >= s.at && c.id > s.early_upto);
    if (mineOpen.length) notes.push({ note: callNote(mineOpen, false) });
    const mineDone = done.filter((c) => wants(c) && told(c) >= s.at);
    if (mineDone.length) notes.push({ note: closeNote(mineDone) });
    if (!notes.length) return;
    let bad = false, upto = s.early_upto;
    for (const n of notes) {
      const r = await push(s, n.note, LATE_SEC).catch((): Sent => 'failed');
      if (r === 'gone') {
        gone++;
        after.push(db.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint));
        return;
      }
      if (r === 'failed') { bad = true; failed++; continue; }
      sent++;
      if (n.upto) upto = Math.max(upto, n.upto);
    }
    if (bad && s.fails + 1 >= MAX_FAILS) after.push(db.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(s.endpoint));
    else if (bad || s.fails || upto !== s.early_upto) after.push(db.prepare('UPDATE push_subs SET fails = ?, early_upto = ? WHERE endpoint = ?').bind(bad ? s.fails + 1 : 0, upto, s.endpoint));
  };
  for (let i = 0; i < subs.length; i += 50) await Promise.all(subs.slice(i, i + 50).map(tell));
  if (after.length) await db.batch(after);
  return `${sent} sent, ${failed} failed, ${gone} gone`;
}

// No 0/O, 1/I/L: the code is read off one screen and typed on another.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A one-use code for this wallet, good for ten minutes. */
export async function makeCode(db: D1Database, wallet: string, now: number): Promise<string> {
  const code = Array.from(crypto.getRandomValues(new Uint32Array(8)), (n) => LETTERS[n % LETTERS.length]).join('');
  await db.batch([
    db.prepare('DELETE FROM alert_codes WHERE until < ? OR wallet = ?').bind(now, wallet),
    db.prepare('INSERT INTO alert_codes (code, wallet, until) VALUES (?, ?, ?)').bind(code, wallet, now + CODE_SEC),
  ]);
  return code;
}

/** The wallet behind a code, which is used up by asking. */
export async function takeCode(db: D1Database, raw: string, now: number): Promise<string | null> {
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const row = await db.prepare('DELETE FROM alert_codes WHERE code = ? RETURNING wallet, until').bind(code).first<{ wallet: string; until: number }>();
  return row && row.until >= now ? row.wallet : null;
}
