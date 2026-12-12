-- Tokens the weekly vote added to Omen's watchlist, one per closed round. The
-- watchlist is the five Omen started with (src/omen.ts) plus these, in order.
-- `weight` and `voters` are the winner's when it was added, and `tally` (JSON)
-- the whole round's, all counted at holders' balances then.
CREATE TABLE added (
  round INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL UNIQUE,
  token TEXT NOT NULL UNIQUE,
  weight REAL NOT NULL,
  voters INTEGER NOT NULL,
  tally TEXT NOT NULL,
  at INTEGER NOT NULL
);
