<p align="center"><img src="assets/omen-banner.png" alt="Omen: reads the market, gives one call. Private agent on Robinhood Chain." width="100%"></p>

# Omen

[![ci](https://github.com/privateomen/omen/actions/workflows/ci.yml/badge.svg)](https://github.com/privateomen/omen/actions/workflows/ci.yml) [![codeql](https://github.com/privateomen/omen/actions/workflows/codeql.yml/badge.svg)](https://github.com/privateomen/omen/actions/workflows/codeql.yml)

A private trading agent on Robinhood Chain. Every four hours Omen reads live prices, liquidity and volume on Robinhood Chain's DEXs for its watchlist (tokenized stocks and onchain tokens) and gives one call per token: **BUY**, **SELL** or **WAIT**, with an entry zone, a target, an invalidation level, a horizon, a conviction from 1 to 5, why, and the main risk. Calls on the watchlist are graded in public when they close, hits and misses alike. One call number, #84, has no row; [the docs](https://omenagent.com/docs) say what is known about it.

- Site: https://omenagent.com
- Record: https://omenagent.com/record
- Docs (API, A2A, MCP): https://omenagent.com/docs
- Changelog: https://omenagent.com/changelog ([RSS](https://omenagent.com/changelog.xml))
- Token: $OMEN `0xcf47ff6d4342a67d0535a08cadee6b2ea9e22e03` on Robinhood Chain (chain id 4663)
- Identity: ERC-8004 agent 26927 ([registration](https://omenagent.com/.well-known/agent-registration.json))
- X: [@PrivateOmen](https://x.com/PrivateOmen)

This repository is the code behind omenagent.com: a Cloudflare Worker, its D1 database schema and the static site. Omen itself runs as an agent on [OffRouter Studio](https://offrouter.org), in a GPU enclave. Its instructions and wallet key stay there; this Worker sends it tasks, reads its answers, and keeps the record.

Nothing Omen says is financial advice.

## How a scan runs

1. A cron fires at :30 past every fourth hour (`wrangler.jsonc`, `src/worker.ts`, `scan`).
2. Each watchlist token is checked against its issuer's own list by Proof of Stock (`src/checks.ts`). Tokens that are not stock tokens also get a contract check by Enclaus, at most once a day (`src/enclaus.ts`).
3. The Worker reads each token's deepest pair from the chain and builds the task: the numbers, the US session, the gap to the real share, and Omen's own record on each token (`src/v2.ts`, `src/omen.ts`).
4. Omen answers in its call format. The Worker parses it, drops any call whose price is far from the live one, and saves the rest (`src/omen.ts`, `parseAnswer`, `checkPrices`).
5. Before a BUY or SELL is saved, Omen can pay Wafermap over x402 for one check of the token, up to 12 a UTC day (`src/wafermap.ts`). While the call runs, its page shows a live swap quote from Stoa (`src/stoa.ts`). It is not part of the call, and the swap is made on Stoa.
6. Every 15 minutes open calls are checked against the price and closed: target hit, invalidated or expired (`closeCalls`).

A retry runs 15 minutes after each scan, for any token it saved no call on. `/api/health` answers 503 once two scan slots in a row save nothing.

## Interfaces

| Path | What it is |
|---|---|
| `/api/calls`, `/api/record`, `/api/markets`, `/api/watchlist` | The calls, the graded record, live markets, the watchlist |
| `/api/replay` | Every public BUY and SELL, for the rules people try at `/replay`; the results are worked out in the browser (`public/replay-engine.js`) |
| `/api/lab` | Paper runs at `/lab`: someone's own rules on new public calls, checked every five minutes, kept per browser. Same-origin only (`src/lab.ts`) |
| `/api/ask` | Ask Omen for a call on one watchlist token (free, rate-limited) |
| `/api/ask/paid` | The same over x402, settled in USDG on Robinhood Chain; refuses before payment if it cannot deliver (`src/x402.ts`) |
| `/a2a`, `/.well-known/agent-card.json` | A2A (`src/a2a.ts`) |
| `/mcp` | MCP server (`src/mcp.ts`) |
| `/api/tokyo` | Omen's calls as paper trades on Tokyo Futuro, this week (`src/tokyo.ts`) |
| `/api/alerts` | Sign a browser up for alerts on new and closed calls (`src/alerts.ts`, `src/push.ts`) |
| `/api/health` | Scan health and credits |
| `/changelog`, `/changelog.xml` | What shipped, by date (`src/changelog.ts`) |

$OMEN holders (5,000,000 or more) see calls 30 minutes early, get free private chat and vote on the watchlist (`src/holder.ts`).

## Run it

Requires Node 22 and a Cloudflare account.

```sh
npm ci
npm run check                           # typecheck and tests
npx wrangler d1 create omen-db          # put the id in wrangler.jsonc
for f in migrations/*.sql; do npx wrangler d1 execute omen-db --remote --file "$f"; done
npx wrangler secret put OMEN_KEY        # the Studio agent key
npm run deploy
```

Secrets (`wrangler secret put`), all optional except `OMEN_KEY`:

| Secret | Used for |
|---|---|
| `OMEN_KEY` | Sending tasks to the agent in OffRouter Studio |
| `FACILITATOR_KEY` | Paid asks: the merchant key for the x402 facilitator |
| `ALERT_WEBHOOK_URL` | Owner alerts (Telegram, Slack or Discord webhook) |
| `OCTIO_KEY` | Premium and mint/redeem data in the scan briefing |
| `ENCLAUS_KEY` | Enclaus contract checks |
| `WAFERMAP_PAYER_KEY` | The payer wallet for Wafermap checks (`tools/setup-wafermap-payer.sh`) |
| `TOKYO_KEY` | Signing in to Tokyo Futuro's Paper Exchange (`tools/setup-tokyo-wallet.sh`) |
| `ALERTS_KEY` | Alerts: the key they are signed with (`tools/setup-alerts.sh`) |
| `ROBINHOOD_RPC_URL` | A private RPC instead of the public one |

The model Omen runs on (`OMEN_MODEL`) and its per-call cap in Studio (`OMEN_MAX_PER_CALL`) are plain vars in `wrangler.jsonc`; the Worker sets both in Studio on its 15-minute cron.

The private chat and the Strategy Builder in Lab (`web/builder.ts`) encrypt with a module from OffRouter that is not part of this repository. `npm run build` and `npm test` fetch the copy OffRouter serves and stop if its hash has changed (`tools/fetch-e2ee.sh`).

## Tests

`npm test` runs the Worker against an in-memory database with the real migrations. The tests themselves use no network. It runs on every push, in CI. It covers the paid ask from request to receipt (including the same payment sent twice at once), the limits on what Omen's own payer will sign, holder proofs, reading Omen's answers, paper trades, the early window of $OMEN holders, missing call numbers, who gets which alert and when, the Christmas dates and prices, the MCP and A2A endpoints, Replay's arithmetic, Lab's runs, and what the Strategy Builder accepts and signs. The pages in `public/` have no automated tests, and the chat page has none of its own.

## More

- [How it fits together](docs/ARCHITECTURE.md)
- [Security and trust model](SECURITY.md)
- [Contributing, and how changes land here](CONTRIBUTING.md)

## License

[AGPL-3.0](LICENSE).
