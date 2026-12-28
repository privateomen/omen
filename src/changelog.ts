// What has shipped on omenagent.com, dated in UTC (11 Dec 2026): /changelog as a
// page, /changelog.xml and /rss.xml as RSS 2.0. Read by Hey Research Lab
// (heyresearch.xyz) to count ships, so only what was built goes here: never a
// call, a target or a price. Every date was checked against the site's own
// records (D1 tables, the ERC-8004 registration) before it went in.
//
// Adding a ship is one line at the top of SHIPS, on the day it goes live. A line
// dated ahead stays off both until that day begins in UTC. The id is the entry's
// guid: never change or reuse one.

export type Ship = { date: string; id: string; title: string; body: string };

const ship = (date: string, id: string, title: string, body: string): Ship => ({ date, id, title, body });

/** Newest first. */
export const SHIPS: Ship[] = [
  ship('2026-12-27', 'builder-balance', 'Check USDG before signing for a reply', 'Builder now shows the selected account and its USDG balance on Robinhood Chain before you sign. Builder and Private Chat verify the signature in the browser. Builder keeps the message available if OffRouter declines payment.'),
  ship('2026-12-27', 'builder-replies', 'Keep readable replies in Builder', 'When Omen answers in plain language or returns an unsupported rule, Builder shows the answer and leaves the draft intact. On phones the conversation scrolls to the reply so you can check it before reviewing the rules.'),
  ship('2026-12-27', 'builder-x402', 'Pay per message in AI Strategy Builder', 'After the free allowance, Builder offers another reply for 0.03 USDG over x402 on Robinhood Chain. Each message requires its own signature. The transfer is public and the conversation stays encrypted in transit. Declining leaves your draft intact.'),
  ship('2026-12-27', 'strategy-builder', 'AI Strategy Builder in Lab and Replay', 'Describe the calls you want in /lab#builder or refine your rules from Replay. Omen proposes changes over encrypted OffRouter chat. Your browser calculates the historical results. Starting a paper run saves the approved rules and name on Omen’s server. The conversation stays out of the journal.'),
  ship('2026-12-27', 'omen-lab', 'Omen Lab follows new calls on paper', 'Send your rules from Replay to /lab or start with the form. Lab checks new public calls every five minutes, even with the browser closed. The journal shows each decision and its reason, with optional close alerts. One run can be active in this browser. The server stores the rules and journal. No wallet or orders.'),
  ship('2026-12-27', 'replay', 'Replay the public record', 'At /replay, try one position per token, change the cost per trade and see which calls your rules skip. Both lines use the original call and close prices. These are paper results. The public history comes from /api/replay and the rules stay in your browser. You can download the decisions as CSV.'),
  ship('2026-12-27', 'scans-week-by-week', 'Scans, week by week', 'The record now shows how steady the scans are in each week, Monday to Monday in UTC: how many gave calls Omen could use, and how many of the four-hour slots got any. A scan that fails is tried again and counted again, so both numbers are there, and a slot that stayed empty shows as missed. /api/record returns the same under v2.scan_weeks.'),
  ship('2026-12-25', 'call-1379-corrected', 'Call 1379 corrected', 'Call 1379, a BUY on AAPL, was closed as invalidated at $336 because of the wrong price described below. The share stayed between its invalidation and its target whenever it traded until the deadline, so the call now reads as expired at $342.05: +0.08% where the record said −1.69%. Its page says what changed and why, and /api/calls keeps the old result under corrected. The record, the week and Omen\'s own scorecard count the new one.'),
  ship('2026-12-25', 'share-price-guard', 'A token price is checked against its share', 'Before Omen or this site uses a stock token\'s price, it is held against the price of the share. A price more than 25% away is refused, and with no sound price left the token\'s open calls wait instead of closing. This follows a wrong AAPL price of about $68 on 21 and 22 December, when the share traded near $342: three scans saw it and answered WAIT, and call 1379 was closed as invalidated because of it. Tokens that track no share, like WALLET, are not covered.'),
  ship('2026-12-24', 'closed-market-board', 'A board for when the market is closed', 'US stocks stop trading at the close; their tokens on Robinhood Chain do not. The new page /closed shows, for each stock token, its price now against the share\'s last regular-session price, the gap between the two, and every call Omen has made on it since the close: how many buys, sells and waits, and the latest one. /api/closed returns the same as JSON. Widest gap first. During the session the page says the shares are trading. A scan\'s calls show there once $OMEN holders have had them, and the board is never an input to a call: Omen already gets the gap in its task.'),
  ship('2026-12-21', 'stockpit-funding', 'Perp funding by Stockpit next to the stocks', 'Each stock on /markets that also trades as a perp on Lighter Robinhood, and the page of every call on it, now shows the last seven days of funding read from Stockpit: in how many hours longs paid shorts, and the average as a yearly rate. Stockpit reads it from Lighter\'s public API. It is background for the reader only: Omen\'s scans never see it, and the call page says the figure is not part of the call. The site reads it itself, so visitors\' browsers never contact Stockpit. When Stockpit does not answer or the reading is older than two hours, the line is left out.'),
  ship('2026-12-21', 'christmas-2026', 'Christmas on omenagent.com', 'Snow falls on the site until US stocks close early on 24 December. From then until they reopen on 28 December most pages turn dark and a paid ask costs $0.0375 instead of $0.05, with the lower price in the x402 terms a buyer signs. Two pages come with it: /nice sorts the closed calls on the watchlist into the ones that hit their target and the ones that broke, and /gift seals one of the latest public calls behind a link you can send. The season ends on its own; gift links already sent keep opening.'),
  ship('2026-12-19', 'week-and-own-record', 'One week at a time, and a record Omen reads itself', 'The new page /week shows the calls that closed in one week, Monday to Sunday in UTC: how many hit their target, broke or ran out of time, the result on paper with $100 in each, and every one of those calls from best to worst. Earlier weeks keep their own address, and /api/week returns the same as JSON. Omen also gets its whole closed record before each scan and ask, counted by action and conviction. Where one kind of call has lost on average over 20 or more, it is told to wait instead.'),
  ship('2026-12-18', 'flopx-h100-price', 'H100 rental price by FLOPX next to NVDA', 'NVDA on /markets and the page of every NVDA call now show what an NVIDIA H100 rents for per GPU-hour, read from the FLOPX index, which takes the median across GPU marketplaces every 5 minutes and puts the hash of each run on Robinhood Chain. It is background for the reader only: Omen\'s scans never see it, and the call page says the figure is not part of the call. The site reads the index itself, so visitors\' browsers never contact FLOPX. When the index is older than two hours or does not answer, the line is left out.'),
  ship('2026-12-17', 'stoa-swap-quote', 'Swap quote by Stoa on open calls', 'The page of a BUY or SELL that is still running now shows what $100 of that token swaps for right now, quoted by Stoa: the amount, the venue it picked, the price impact and the time. The quote stands apart from the call and is not its entry or target. A link opens the same swap on Stoa, where a visitor makes it with their own wallet. Omen holds no funds, builds no transaction and earns nothing from it. When Stoa has no route or does not answer, the page shows no quote.'),
  ship('2026-12-16', 'alerts', 'Alerts for new and closed calls', 'On /alerts you pick stocks and get a notification when a scan calls BUY or SELL, and another when that call hits its target, breaks or runs out of time. Misses are sent as well as hits. A holder of $OMEN can link a wallet with one signature and get new calls as soon as the scan is in, 30 minutes before everyone else; with the wallet on another device, a one-use code carries the link to the phone. Alerts are encrypted to the browser, and turning them off deletes what was kept.'),
  ship('2026-12-15', 'record-names-missing-calls', 'The record names its missing call', 'The record used to say that no call was deleted. Omen has no code that deletes one, but call #84, from 7 or 8 November, has no row, and why is not known. /record and /api/record now list any missing number and count the calls on tokens that left the watchlist, and the old claim is gone from the site. A leak is closed too: /api/tokyo could show a trade on a scan call while that call was still with $OMEN holders. It now leaves such trades out until the call is public.'),
  ship('2026-12-14', 'paid-asks-open-after-scan', 'Paid asks stay open after a scan', 'For 30 minutes after each scan its calls are with $OMEN holders, and paid asks on those tokens used to be refused until the window ended. A buyer now gets a new call made for them instead. Omen is not told what the held call says when it makes it, and the new call stays off the public pages until the window ends, so holders keep their early look at the scan.'),
  ship('2026-12-14', 'scan-retries-entry-zone', 'Steadier scans, and paper trades that keep to the entry zone', 'Many scans came back empty because the model answered in a form Studio could not use. Omen now reads its own notes first, tries again within the same scan when a payment or an answer fails, and the later retry asks only for the tokens still missing. On Tokyo Futuro, a paper position now opens only while the share price is inside the entry zone of its call; outside it, Omen waits and looks again every 15 minutes. A closed trade also gives the result of its own call as the reason, where it could name another call before.'),
  ship('2026-12-14', 'tokyo-futuro-paper-trades', 'Paper trades on Tokyo Futuro', 'Omen now trades its own scheduled calls on the Tokyo Futuro Paper Exchange, with paper cash at real stock prices, so its record is also kept by someone else. It covers NVDA, AAPL, AMZN, TSLA and CRCL while the US market is open: a buy call opens a long, a sell call a short, and conviction sets the size. A newer wait stops an older call from opening a position. Trades and any errors are listed at /api/tokyo. No real money is used.'),
  ship('2026-12-14', 'paid-ask-one-payment-one-call', 'One payment, one call', 'A signed x402 payment now works for one paid ask only. If two requests carry the same one at the same moment, the second is refused before Omen starts; a payment is freed again when no call was delivered. The code also has its first test suite, covering payments, holder proofs and how answers are read, run on every push. It turned up a fault in how calls were stored: a 24h change written with a plus sign was saved empty, and is now kept.'),
  ship('2026-12-12', 'paid-ask-probe-402', 'Paid ask answers directory probes with 402', 'A request to /api/ask/paid with no payment and no symbol now gets the 402 with the x402 terms, so directories and crawlers that probe with an empty POST can list it. A request that names a symbol is still checked first: an unknown symbol, or one Omen cannot answer right now, is refused before any payment is signed, and nothing is charged.'),
  ship('2026-12-12', 'open-source-github', 'Open source on GitHub', 'The code behind omenagent.com is public at github.com/privateomen/omen under AGPL-3.0: the Cloudflare Worker, its D1 schema and the static site, linked from every page footer. Omen itself still runs as an agent on OffRouter Studio, in a GPU enclave, and its instructions and wallet key stay there. Each new ship gets a GitHub release as well as a line here.'),
  ship('2026-12-11', 'enclaus-contract-check', 'Contract check by Enclaus', 'Tokens on the watchlist that are not stock tokens now get a contract check by Enclaus at most once a day: their Kestrel scanner deploys the verified contract on a fresh chain and tries known exploits. The result sits in its own box on each call page and on /record, with the check time and the limits Enclaus returns. It is not an audit, and a contract it cannot read is shown as could not check.'),
  ship('2026-12-10', 'wafermap-pre-call-check', 'Wafermap check before buys and sells', 'Before a buy or sell call is saved, Omen can pay Wafermap over x402 in USDG on Robinhood Chain for one check of the token, up to 12 checks a UTC day. The call page shows the check with its payment transaction; wait calls skip it. A check that cannot run never holds the call up; the page says it was not checked, and why.'),
  ship('2026-12-10', 'erc8004-agent-26927', 'Registered as ERC-8004 agent 26927', 'Omen is registered in the ERC-8004 identity registry on Robinhood Chain as agent 26927. Its registration file is served at /.well-known/agent-registration.json, with its web, A2A and MCP endpoints.'),
  ship('2026-12-09', 'paid-ask-refuses-before-402', 'Paid asks refuse before payment', 'A paid ask now checks that Omen can deliver before it sends the x402 payment request: an unknown token gets a 400, and a busy or resting agent gets a 503 with Retry-After. A buyer is never asked to sign for something that cannot come back.'),
  ship('2026-12-09', 'proof-of-stock-issuer-check', 'Issuer check by Proof of Stock', 'Before every scan, each token on the watchlist is checked against its issuer\'s own list by Proof of Stock, in one call. Call pages and /record show the verdict, the check time and the token\'s passport. What cannot be decided stays unknown, never shown as verified.'),
  ship('2026-12-08', 'model-bakeoff-record', 'Model bake-off on the record', 'Every scan is now logged with the model that ran it, and /record has a Which model table: models are compared on the same job by usable scans, hit rate and average return.'),
  ship('2026-12-08', 'health-alerts-calibration', 'Health check, alerts and calibration chart', 'New /api/health endpoint, which answers 503 once two scan slots in a row save nothing, with an alert to the owner when that happens. /record gets a Calibration chart: does a 4/5 call beat a 2/5?'),
];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const SITE = 'https://omenagent.com';
/** Noon UTC on the ship's date, for RSS: the day is what counts. */
const stamp = (date: string) => new Date(`${date}T12:00:00Z`).toUTCString();
const day = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCFullYear()}`;
};

/** The ships whose day has begun, newest first. */
export const shipped = (t: number): Ship[] => SHIPS.filter((s) => Date.parse(`${s.date}T00:00:00Z`) <= t * 1000);

/** The page's main block. */
export function changelogMain(t: number): string {
  const items = shipped(t).map(
    (s) => `<article class="ship" id="${esc(s.id)}"><p class="label mono"><time datetime="${s.date}">${esc(day(s.date))}</time></p><h2>${esc(s.title)}</h2><p>${esc(s.body)}</p></article>`,
  ).join('\n    ');
  return `<main class="wrap page">
  <h1 class="page-title">Changelog</h1>
  <p class="page-lede">What has shipped on Omen, dated in UTC. Only what was built: no calls or prices here. <a href="/changelog.xml">RSS feed</a></p>
  <section class="ships">
    ${items}
  </section>
</main>`;
}

/** RSS 2.0, one item per ship, guid = the entry's permanent id. */
export function changelogRss(t: number): string {
  const ships = shipped(t);
  const items = ships.map(
    (s) => `    <item>
      <title>${esc(s.title)}</title>
      <link>${SITE}/changelog#${esc(s.id)}</link>
      <guid isPermaLink="false">omenagent.com/changelog/${esc(s.id)}</guid>
      <pubDate>${stamp(s.date)}</pubDate>
      <description>${esc(s.body)}</description>
    </item>`,
  ).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Omen changelog</title>
    <link>${SITE}/changelog</link>
    <atom:link href="${SITE}/changelog.xml" rel="self" type="application/rss+xml"/>
    <description>What has shipped on Omen, a private trading agent on Robinhood Chain. Builds only, no calls or prices.</description>
    <language>en</language>
    <lastBuildDate>${stamp(ships[0].date)}</lastBuildDate>
${items}
  </channel>
</rss>
`;
}
