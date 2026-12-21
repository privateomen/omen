-- Alerts on a phone or browser (src/alerts.ts). endpoint is the push service's
-- address for one browser; symbols is a JSON list, null = the whole watchlist.
-- wallet is set only when a holder linked one: its $OMEN is read from the chain
-- each time a scan's calls go to holders first. early_upto is the last call id
-- that browser was told early, so it does not hear of the same call twice.
CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  symbols TEXT,
  wallet TEXT,
  early_upto INTEGER NOT NULL DEFAULT 0,
  fails INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
-- One row per thing said about a call (early, open, close): whoever writes it sends it.
CREATE TABLE alerts_sent (
  call_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (call_id, kind)
);
-- A code a holder carries from the browser with their wallet to their phone. One use.
CREATE TABLE alert_codes (
  code TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  until INTEGER NOT NULL
);
