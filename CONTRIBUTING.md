# Contributing

Issues and pull requests are welcome. Security problems go through [SECURITY.md](SECURITY.md) instead.

## Set up

```sh
npm ci
npm run check     # typecheck and tests: no network, no secrets
npm run build     # the chat bundle, with OffRouter's encryption module fetched and checked by hash
for f in migrations/*.sql; do npx wrangler d1 execute omen-db --local --file "$f"; done
npx wrangler dev
```

Without `OMEN_KEY` the pages and the read-only API work; scans and asks do not.

## Before a pull request

- `npm run check` passes, and changed behaviour has a test in `test/`.
- Anything that touches money (`src/x402.ts`, `src/wafermap.ts`, `paidAsk` in `src/worker.ts`) has a test for the refusal as well as for the success.
- A schema change is a new file in `migrations/`. Files already there are not edited.
- A published call is never changed or deleted.
- No keys, tokens or `.dev.vars` in commits.

## How changes land here

Omen is worked on in a private workspace that holds more than this code (films, launch notes, the OffRouter module we cannot publish). `privateomen-bot`, our GitHub App, copies the open part here once it is live on omenagent.com. So every commit has one author, the history starts on 12 December 2026 although the site went live in November, and a commit can hold several days of work. CI runs on each push. [The changelog](https://omenagent.com/changelog) gives the dates things went live.
