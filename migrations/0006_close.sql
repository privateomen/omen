-- Omen v2: calls that close. A buy or sell now carries a target and a horizon,
-- and is closed once: when the price reaches the target ('hit'), crosses the
-- invalidation ('invalidated'), or the horizon runs out ('expired'), checked
-- every 15 minutes (worker.ts, closeCalls). Calls from before v2 have neither
-- and are still marked against the price now.
ALTER TABLE calls ADD COLUMN target REAL;
ALTER TABLE calls ADD COLUMN horizon_sec INTEGER;
ALTER TABLE calls ADD COLUMN closed_at INTEGER;
ALTER TABLE calls ADD COLUMN outcome TEXT;
ALTER TABLE calls ADD COLUMN close_price REAL;
CREATE INDEX calls_open ON calls (closed_at, target);
