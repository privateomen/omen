-- $OMEN holders' weekly vote on the next token Omen covers. One vote per wallet
-- per round (Monday to Monday, UTC); voting again replaces it. `weight` is the
-- wallet's $OMEN when it voted; the open round is counted at balances now.
CREATE TABLE votes (
  round INTEGER NOT NULL,
  wallet TEXT NOT NULL,
  token TEXT NOT NULL,
  symbol TEXT NOT NULL,
  weight REAL NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (round, wallet)
);
CREATE INDEX votes_round ON votes (round, token);
