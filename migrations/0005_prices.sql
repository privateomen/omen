-- The last good DexScreener answer for the watchlist, shared by every location
-- (src/worker.ts, dexPairs): fetched at most once a minute, and served, with its
-- time, while DexScreener rate-limits Cloudflare. `pairs` is its JSON.
CREATE TABLE prices (
  key TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  pairs TEXT NOT NULL
);
