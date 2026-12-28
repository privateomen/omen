-- Quotes observed after release are separate from the call prices used to grade the paper book.
CREATE TABLE IF NOT EXISTS replay_quotes (
  call_id INTEGER NOT NULL,
  usd INTEGER NOT NULL,
  public_at INTEGER NOT NULL,
  observed_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  quote_json TEXT,
  PRIMARY KEY (call_id, usd)
);
