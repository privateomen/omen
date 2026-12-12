-- One row per token call Omen makes, from the site's scans or from a visitor's ask.
CREATE TABLE calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  source TEXT NOT NULL,          -- 'scan' or 'ask'
  run_at INTEGER,                -- the run that made it, as Studio records it
  symbol TEXT NOT NULL,
  action TEXT NOT NULL,          -- BUY, SELL or WAIT
  price REAL,
  change_24h REAL,
  liquidity REAL,
  volume REAL,
  entry_lo REAL,
  entry_hi REAL,
  invalidation REAL,
  conviction INTEGER,
  why TEXT,
  risk TEXT,
  headline TEXT                  -- the run's "The omen: …" line
);
CREATE INDEX calls_at ON calls (at DESC);
CREATE INDEX calls_symbol ON calls (symbol, at DESC);

-- Visitors' asks, for the rate limit. The address is hashed, never kept.
CREATE TABLE asks (who TEXT NOT NULL, symbol TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX asks_at ON asks (at);
