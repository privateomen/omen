-- One row per x402 payment a paid ask has started on (x402.ts, claimPayment).
-- An EIP-3009 authorization settles once, but two requests carrying the same one
-- could both pass /verify before either settles, and the second call would be
-- delivered unpaid. The primary key lets one of them through. The row is removed
-- when no call was delivered, so the buyer can use the same payment again.
CREATE TABLE IF NOT EXISTS payment_claims (
  id TEXT PRIMARY KEY,        -- payer address : authorization nonce, lowercase
  at INTEGER NOT NULL         -- unix
);
