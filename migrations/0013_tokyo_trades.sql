-- Omen's paper trades on Tokyo Futuro's Paper Exchange (tokyo.ts), one row per
-- trade sent: a BUY call opens a long, a SELL call a short, and the position is
-- closed when the call closes. Paper cash only, at Tokyo's real stock prices.
-- Rows with ok = 0 are trades Tokyo refused, kept with its reason.
CREATE TABLE IF NOT EXISTS tokyo_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,        -- when it was sent (unix)
  season TEXT NOT NULL,       -- Tokyo's week: its Monday, YYYY-MM-DD (UTC)
  call_id INTEGER NOT NULL,   -- calls.id
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,         -- buy | short | sell | cover
  usd REAL,                   -- null for a close (all: true)
  reason TEXT NOT NULL,
  ok INTEGER NOT NULL,
  error TEXT,
  answer TEXT                 -- Tokyo's answer, cut short
);
CREATE INDEX IF NOT EXISTS tokyo_trades_season ON tokyo_trades (season, symbol);
