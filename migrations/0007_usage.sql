-- How much Omen is used, counted per day and channel (worker.ts, track): no
-- addresses, no wallets, no content, only how many. Channels: ask (Quick ask
-- requests), ask_paid (x402 asks settled), mcp (MCP tool calls), a2a (A2A
-- messages), api (API reads from outside the site), page (site pages served),
-- call_page (shared call links opened), chat (private chats, read from Omen's
-- Studio runs after each scan).
CREATE TABLE usage (
  day TEXT NOT NULL,
  channel TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, channel)
);
-- Small state the worker keeps between runs, such as the last chat counted.
CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
