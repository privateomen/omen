-- Each scan's issuer check of the watchlist tokens with Proof of Stock
-- (proofofstock.com, verify_stock_tokens on Robinhood Chain; checks.ts). The
-- result for every token is shown on its call pages and on /record, along with
-- the check time and the token's passport link. Proof of Stock's terms: an
-- unknown result stays unknown and is never shown as verified.
CREATE TABLE IF NOT EXISTS token_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,        -- when Omen asked (unix)
  symbol TEXT NOT NULL,
  token TEXT NOT NULL,
  status TEXT NOT NULL,       -- listed | not_listed | impostor | unknown
  issuer TEXT,                -- robinhood, ondo: who lists it, when listed
  imitates TEXT,              -- the listed symbol an impostor copies
  checked_at TEXT,            -- Proof of Stock's own check time (ISO), null when unknown
  passport TEXT,              -- the token's passport page on proofofstock.com
  note TEXT                   -- why unknown, or Proof of Stock's summary
);
CREATE INDEX IF NOT EXISTS token_checks_symbol ON token_checks (symbol, at);
