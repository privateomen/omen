-- Wafermap's check of each BUY or SELL call, paid over x402 before the call is
-- saved (wafermap.ts): stock-signal for listed stock tokens (DEX vs Chainlink),
-- token-due-diligence for anything else (Wafermap's rule dd-1). Shown on the
-- call's page with the payment's transaction. A failed check is kept with its
-- reason and shown as "not checked".
CREATE TABLE IF NOT EXISTS wafer_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,        -- when Omen paid (unix)
  call_id INTEGER NOT NULL,   -- calls.id
  symbol TEXT NOT NULL,
  kind TEXT NOT NULL,         -- stock-signal | token-due-diligence
  ok INTEGER NOT NULL,        -- 1 = paid and answered
  premium_pct REAL,           -- stock-signal: DEX vs Chainlink, percent
  level TEXT,                 -- stock-signal stance, or the dd-1 level
  summary TEXT,
  tx TEXT,                    -- the payment's transaction on Robinhood Chain
  usd REAL,
  error TEXT                  -- why it did not run
);
CREATE INDEX IF NOT EXISTS wafer_checks_call ON wafer_checks (call_id);
