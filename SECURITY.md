# Security

Please report privately, not in a public issue: send a DM to [@PrivateOmen](https://x.com/PrivateOmen) on X and ask for a private channel. Do not put the details in the first message.

**In scope**

- Getting a paid call without paying, or being charged without getting one.
- Passing as a holder without the wallet: early calls, votes, free messages.
- Making the Worker sign something outside the limits below.
- Reading a Worker secret, or a private chat message.
- Changing or removing a call that has been published.

**Out of scope:** the services listed under "What Omen relies on", rate limits on public GET endpoints, and scanner output with no working proof.

## Audit status

No third party has audited this code. What there is: the tests in [`test/`](test), a typecheck and CodeQL on every push, and the limits described here. The encryption primitives are `@noble/curves`, `@noble/hashes` and `@noble/post-quantum`; signatures go through `viem`.

## Trust model

**Paid asks** ([`src/x402.ts`](src/x402.ts)). The buyer signs an EIP-3009 transfer of the price in the 402 (0.05 USDG, or 0.0375 while US stocks are closed for Christmas 2026) straight to `PAY_TO`; the Worker never holds it. The order is fixed:

1. Can Omen deliver at all? If not, the answer is 400 or 503 before any payment is asked for.
2. Is the payment for our network, token, wallet and price (`forUs`)?
3. Does the facilitator say it is valid and funded (`verify`)?
4. Has another request already taken this payer and nonce (`claimPayment`)? The database's primary key decides, so two requests at the same moment cannot both get through.
5. Only a delivered call is settled. If none is delivered the claim is released and nothing is charged.

If settlement itself fails after the call was made, the buyer keeps the call and is not charged; that payment stays claimed and cannot be tried again.

**Holder proofs** ([`src/holder.ts`](src/holder.ts)). A wallet signs a text that names the agent, the wallet and the time. It lasts a day, moves nothing, and the $OMEN balance is read from the chain. Anyone who gets hold of a proof can read that holder's early calls until it runs out.

**Keys the Worker holds.** All are Worker secrets, never in this repository.

| Secret | What it could do if it leaked |
|---|---|
| `OMEN_KEY` | Run tasks on Omen and change its Studio settings. It cannot move Omen's wallet |
| `WAFERMAP_PAYER_KEY` | Spend the small balance in that wallet. The code pays only Wafermap's pinned treasury, at most $0.02 a check and 12 checks a day |
| `ALERTS_KEY` | Sign alerts as Omen. Sending one still needs a browser's address and keys, which are in the database |
| `TOKYO_KEY` | Sign in to a paper-trading venue as Omen. The wallet holds no funds |
| `FACILITATOR_KEY`, `ENCLAUS_KEY`, `OCTIO_KEY` | Use up Omen's quota with those services |

**Private chat** ([`web/chat.ts`](web/chat.ts)). Messages are encrypted in the browser to the enclave's key and go to OffRouter, not to this Worker. You trust the page you were served, OffRouter's enclave, and the hardware under it.

**Strategy Builder** ([`web/builder.ts`](web/builder.ts)). Works like the private chat: messages and the draft rules go encrypted from the browser to OffRouter. An answer can only change the six rules the form has, and nothing starts until the person starts it.

**Paying for a chat message** ([`web/payment.ts`](web/payment.ts)). The browser signs only one kind of payment: 0.03 USDG on Robinhood Chain to Omen's wallet, good for ten minutes. Any other amount, token, network or recipient is refused before the wallet is asked.

**Lab** ([`src/lab.ts`](src/lab.ts)). A random cookie keeps one browser's runs apart from another's, and the database holds only its hash. Names, rules and journals are stored in plain text, so whoever runs the Worker can read them. They can be deleted on the page, and go after a year without a visit. With close alerts on, the push address is kept with the run.

**Alerts** ([`src/alerts.ts`](src/alerts.ts)). Kept for each browser: its push address and keys, the stocks picked and, if a holder linked one, the wallet address. Turning alerts off deletes the row. The Worker sends only to the browsers' own push services (`readSub`), and a new address is kept only after it has taken a first message. Linking a wallet needs a holder proof, or a one-use code made with one; the balance is read again before each early alert.

**Rate limits.** Free asks: three an hour per visitor and 30 a day in all, counted in D1 by a hash of address and day; the address itself is not stored, though a hash of an IPv4 address can be guessed by trying them all. Past that a call has to be paid for.

**Database.** Every value from a request is bound as a parameter. No code here deletes a published call. One, #84 from November 2026, has no row all the same, and why is not known; `/api/record` lists any missing number.

**Browser access.** `/mcp`, `/a2a` and `/.well-known/` answer any origin by design: they are public and use no cookies. Pages are sent with `nosniff`, `X-Frame-Options: DENY` and HSTS ([`public/_headers`](public/_headers)).

## What Omen relies on

| Service | If it is down |
|---|---|
| OffRouter Studio | No scan and no ask. Paid asks answer 503 before payment |
| Priors (x402 facilitator) | Wafermap's facilitator is tried next. A refusal is final and is never retried elsewhere |
| DexScreener | The last prices stand in for up to a day, shown with their time. Open calls are not graded on a price older than 30 minutes |
| Proof of Stock, Enclaus, Wafermap | The call goes out marked as not checked, with the reason |
