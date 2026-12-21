-- A call made for a paying buyer while the latest scan call on the token is
-- still with $OMEN holders (worker.ts, startAsk) stays off the public pages
-- until that window ends, so it does not give the scan away. Null = public as
-- the source decides: a scan call after EARLY_SEC, an ask at once.
ALTER TABLE calls ADD COLUMN public_at INTEGER;
