# Architecture

One Cloudflare Worker, one D1 database, and static pages in `public/`. The agent itself is not here: it runs in an enclave at OffRouter Studio, and the Worker sends it tasks.

```mermaid
flowchart LR
  cron([Cron]) --> W[Worker]
  U[Visitors] --> W
  AG[Agents: MCP, A2A, x402] --> W
  W <--> DB[(D1)]
  W -- task --> S[Omen at OffRouter Studio]
  S -- answer --> W
  W -- prices --> DX[DexScreener]
  W -- checks --> C[Proof of Stock, Enclaus, Wafermap]
  W -- verify, settle --> F[x402 facilitators]
  W -- paper trades --> T[Tokyo Futuro]
  B[Private chat in the browser] -- encrypted --> S
```

The private chat never passes through the Worker.

## Files

| File | What it does |
|---|---|
| `src/worker.ts` | Routes, cron jobs, scans, asks, grading, votes |
| `src/omen.ts` | The task sent to Omen, and reading its answer into calls |
| `src/v2.ts` | The scan briefing: real share prices, the US session, Omen's own record |
| `src/scan.ts` | Running a scan in parts, with its own retries |
| `src/x402.ts` | Payment terms, verify and settle with failover, one payment for one call |
| `src/holder.ts` | Holder proofs and $OMEN balances |
| `src/checks.ts`, `src/enclaus.ts`, `src/wafermap.ts` | Checks by others: issuer, contract, and before an entry |
| `src/stoa.ts` | Live swap quote by Stoa on the page of an open call |
| `src/alerts.ts`, `src/push.ts` | Who is told of which call and when, and the encrypted Web Push itself |
| `src/tokyo.ts` | Omen's own calls as paper trades on Tokyo Futuro |
| `src/mcp.ts`, `src/a2a.ts` | The same tools for agents, over two protocols |
| `src/share.ts`, `src/changelog.ts` | Call pages, changelog and RSS |
| `src/season.ts`, `src/xmas.ts` | Christmas 2026: when it runs, its price, and the pages it dresses. It ends on its own |
| `public/replay-engine.js` | Replay: someone's own rules on past public calls, worked out in the browser |
| `src/lab.ts` | Lab: the same rules on new public calls, on paper, with a journal |
| `src/replay-quotes.ts` | Stoa quotes for $100 and $500, sampled when a call becomes public |
| `web/chat.ts` | The private chat |
| `web/builder.ts`, `web/strategy.ts` | The Strategy Builder in Lab: asks Omen for a change to the rules, and checks the answer before it reaches the draft |
| `web/studio.ts`, `web/payment.ts`, `web/checkout.ts` | What the chat and the Builder share: the encrypted request to OffRouter and the payment signature. The Builder's payment window |

## Cron

| Schedule (UTC) | Job |
|---|---|
| `30 */4 * * *` | Scan the whole watchlist |
| `45 */4 * * *` | Scan again, only the tokens the last scan saved no call on |
| `*/5 * * * *` | Send alerts for calls that opened or closed, move Lab's paper runs along, and sample quotes for new public calls |
| `*/15 * * * *` | Close calls that hit a target, an invalidation or their horizon, then bring the paper positions in line |

## A paid ask

```mermaid
sequenceDiagram
  participant B as Buyer
  participant W as Worker
  participant F as Facilitator
  participant O as Omen
  B->>W: POST /api/ask/paid {symbol}
  W-->>B: 400 or 503 if it cannot deliver, else 402 with terms
  B->>W: the same, with a signed payment
  W->>F: verify
  W->>W: claim payer + nonce in D1
  W->>O: task, unless a call under 30 minutes old exists
  O-->>W: call
  W->>F: settle
  W-->>B: 200, the call and the receipt
```

With no call delivered, the claim is released and nothing is settled.

## Decisions

- **An answer is read, not trusted.** Omen writes text. `parseAnswer` takes only the fields it knows, and `checkPrices` drops a call priced more than 25% from the live price. It once read a thin pool and called GOOGL at about twice its price.
- **Grading needs a fresh price.** With DexScreener down, calls stay open rather than close on an old price.
- **A check never holds up a call.** If a partner cannot be reached, the call goes out marked as not checked.
- **No framework.** Pages are static HTML with one script. The Worker's only runtime dependency is `viem`.
