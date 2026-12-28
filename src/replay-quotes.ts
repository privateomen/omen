import { stoaQuote } from './stoa';
import type { Watchlist } from './omen';

type Candidate = {
  id: number; symbol: string; action: 'BUY' | 'SELL'; price: number;
  released: number; closed_at: number | null; expires: number;
};

// Two five-minute ticks to catch a missed run. Never label a late observation as a quote at release.
export async function archiveQuotes(db: D1Database, list: Watchlist, at: number, early: number) {
  const { results } = await db.prepare(
    `WITH recent AS (
       SELECT id, symbol, action, price, closed_at, at + horizon_sec AS expires,
         COALESCE(public_at, CASE WHEN source = 'scan' THEN at + ? ELSE at END) AS released
       FROM calls WHERE at >= ? AND target IS NOT NULL AND action IN ('BUY','SELL') AND price > 0
     ) SELECT * FROM recent WHERE released >= ? AND released < ?
       AND NOT EXISTS (SELECT 1 FROM replay_quotes WHERE call_id = recent.id)
       ORDER BY released, id LIMIT 12`
  ).bind(early, at - early - 600, at - 600, at).all<Candidate>();
  const pending = results.filter(c => Object.hasOwn(list, c.symbol));
  for (let i = 0; i < pending.length; i += 3) {
    const writes = await Promise.all(pending.slice(i, i + 3).flatMap(c => ([100, 500] as const).map(async usd => {
      const closed = c.closed_at ?? c.expires;
      const q = closed > at ? await stoaQuote(c.action, c.symbol, list[c.symbol], c.price, usd) : null;
      const observed = Math.floor(Date.now() / 1000);
      const status = closed <= c.released ? 'closed_before_access'
        : closed <= observed ? 'closed_before_sample'
        : !q ? 'unavailable'
        : q.quoted_at < c.released || q.quoted_at > observed + 2 || q.quoted_at + q.valid_sec <= observed ? 'stale'
        : 'quoted';
      return db.prepare(
        'INSERT OR IGNORE INTO replay_quotes (call_id,usd,public_at,observed_at,status,quote_json) VALUES (?,?,?,?,?,?)'
      ).bind(c.id, usd, c.released, observed, status, status === 'quoted' ? JSON.stringify(q) : null);
    })));
    await db.batch(writes);
  }
}
