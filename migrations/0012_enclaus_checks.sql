-- Enclaus contract check (Kestrel, kestrel.enclaus.dev, partner key) of each
-- non-stock token on the watchlist, at most once a day (enclaus.ts). Shown on
-- call pages and /record in its own box, "Contract check by Enclaus", with the
-- limits field Enclaus returns. Their terms: none-found is never shown as safe,
-- could-not-check is shown as exactly that.
CREATE TABLE IF NOT EXISTS enclaus_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,        -- when Omen asked (unix)
  symbol TEXT NOT NULL,
  token TEXT NOT NULL,        -- lowercase address
  status TEXT NOT NULL,       -- none-found | exploit-found | could-not-check | error
  summary TEXT,               -- Enclaus's summary, or why it could not check
  contract TEXT,              -- contract name Kestrel scanned
  tried INTEGER,              -- candidate exploits tried
  limits TEXT,                -- the limits Enclaus returned (JSON), shown with the result
  error TEXT                  -- not-verified kind, or the failure
);
CREATE INDEX IF NOT EXISTS enclaus_checks_token ON enclaus_checks (token, at);
CREATE INDEX IF NOT EXISTS enclaus_checks_symbol ON enclaus_checks (symbol, at);
