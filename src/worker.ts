// omenagent.com: Omen's own site. Pages from public/, and:
//
//   GET  /api/omen      Omen's public standing in OffRouter Studio, and its token
//                       once launched (read from StudioRegistry.tokenOfAgent)
//   GET  /api/watchlist the tokens Omen calls: the ten it started with, then each week's winner
//   GET  /api/markets   the watchlist, live from DexScreener, with Omen's last call on each
//   GET  /api/calls     Omen's calls, newest first, each against the price now (?symbol=, ?limit=)
//   GET  /api/closed    stock tokens against their shares while the US market is shut (closed.ts)
//   GET  /api/week      the calls that closed in one week (week.ts)
//   GET  /api/replay    chronological public v2 calls for browser-side replay
//   GET  /api/record    the scorecard: every call counted by action, token and conviction, best and worst
//   GET  /api/usage     how much Omen is used, by channel (usage table): how many, never who
//   GET  /api/health    whether scans are landing: the last scan, failed slots in a row, credits
//   GET  /c/<id>        one call on its own page, to share (share.ts)
//   POST /api/ask       {symbol}: a fresh call from Omen. Streams blank lines while
//                       Omen works, then one line of JSON. Past the free asks it answers
//                       402: pay 0.05 USDG over x402 (x402.ts), settled when a call is delivered.
//   GET  /api/holder    the X-Omen-Holder proof, checked: the wallet, its $OMEN, whether it counts
//   GET  /api/votes     this week's watchlist vote, counted at holders' balances now
//   POST /api/vote      {token}: a holder's vote for the next token Omen covers
//   POST /mcp           the same, as a remote MCP server (mcp.ts): markets, calls, ask, vote
//   POST /a2a           the same again, as an A2A agent (a2a.ts); its card at
//                       /.well-known/agent-card.json (and agent.json, v0.3)
//   GET  /.well-known/agent-registration.json  Omen's ERC-8004 registration file
//
// $OMEN holders (holder.ts) see each scan's calls EARLY_SEC before everyone
// else, and vote on the watchlist. Until the token is launched there are no
// holders, and every call is public as soon as it is made.
//
// Every four hours the cron has Omen call the whole watchlist, and 15 minutes
// later a second cron runs the scan again if the first saved nothing (retry). The first run after
// a week's vote closes adds the winner to the watchlist first (promote). Omen's agent key
// (OMEN_KEY) is a secret; nothing here holds a wallet key or sends a transaction.
import { getAddress } from 'viem';
import { WAFERMAP_DAILY_CHECKS, buyCheck, saveWaferChecks, waferCheckFor, type WaferCheck } from './wafermap';
import { HOLDER_MIN, RPC, balances, holderMessage, readProof, useRpc } from './holder';
import { CORS as A2A_CORS, agentCard, serveA2A } from './a2a';
import { MCP_VERSIONS, serveMcp, type McpTool } from './mcp';
import { joinAnswers, parts, runParts } from './scan';
import { CORRECTIONS } from './corrections';
import { soundPairs } from './prices';
import { STOCK, briefing, calibration, fitted, shares, type Graded, type PastCall } from './v2';
import { loadScanWeeks } from './scans';
import { loadWeek, readWeek, weekDescription, weekMain, weekStart, weekTitle } from './week';
import { TOKYO_STOCKS, tokyoView, tradeTokyo } from './tokyo';
import { COMPUTE_FOR, h100 } from './flopx';
import { funding, fundingAll } from './stockpit';
import { body as callBody, description as callDescription, heldBody, page as callPage, title as callTitle, type SharedCall } from './share';
import { NETWORK, PRICE_USD, facilitators, forUs, paymentRequired as challenge, paymentResponse, readPayment, settle, verify, claimPayment, paymentId, releasePayment } from './x402';
import { CLOSES, REOPENS, inUsd, priceAt, termsFor } from './season';
import { giftMain, giftPage, listMain, seasonal, wants, type Closed, type Season } from './xmas';
import { changelogMain, changelogRss } from './changelog';
import { buildBoard, closedDescription, closedMain, closedTitle, type BoardCall } from './closed';
import { MAX_SUBS, makeCode, sendAlerts, takeCode, type SubRow } from './alerts';
import { publicKey, readSub, sender, type PushKey } from './push';
import { QUOTE_SEC, quotable, stoaQuote } from './stoa';
import { archiveQuotes } from './replay-quotes';
import { labApi, labSchedule } from './lab';
import { ENCLAUS_DAILY_CHECKS, enclausKeyCheck, contractCheckFor, latestContractChecks, refreshContracts } from './enclaus';
import { OCTIO_DAILY_CALLS, octioKeyCheck, checkFor, checkLine, latestChecks, octioLines, saveChecks, verifyTokens, type TokenCheck } from './checks';
import { AGENT, STARTING_WATCHLIST, STUDIO, TICKER, askTask, checkPrices, dataLines, headline, parseAnswer, runTask, scanTask, type Call, type TaskResult, type Watchlist } from './omen';

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  DB: D1Database;
  OMEN_KEY: string;
  ROBINHOOD_RPC_URL?: string;
  /** Priors, the x402 facilitator paid asks settle through, and Omen's merchant key for it (secrets). Unset = no paid asks. */
  FACILITATOR_URL?: string;
  FACILITATOR_KEY?: string;
  /** Where paid asks pay (wrangler.jsonc): the wallet registered with Priors. Unset = Omen's own wallet. */
  PAY_TO?: string;
  /** Optional secret: a webhook that gets alerts as POST {text, content}. A Telegram sendMessage URL with ?chat_id=, or a Slack or Discord webhook. Unset = alerts go to the logs only. */
  ALERT_WEBHOOK_URL?: string;
  /** The model Omen should run on (wrangler.jsonc vars). When Omen's card says otherwise, the Worker switches it in Studio with OMEN_KEY, so the key never leaves Cloudflare. Unset = leave the model alone. */
  OMEN_MODEL?: string;
  OMEN_MODEL_PLAN?: { from: string; model: string }[];
  /** Omen's Studio cap per model call, in dollars (wrangler.jsonc vars). Studio's page only shows it; the Worker sets it with OMEN_KEY (syncLimit). Unset = leave it alone. */
  OMEN_MAX_PER_CALL?: string;
  /** Octio's pilot key (secret, wrangler secret put OCTIO_KEY): premium and mint/redeem flows in the scan briefing (checks.ts). Unset = none. */
  OCTIO_KEY?: string;
  /** Enclaus partner key, 200 contract checks a day (secret ENCLAUS_KEY; enclaus.ts). Unset = no checks. */
  ENCLAUS_KEY?: string;
  /** Local preview of the Christmas pieces before their dates (xmas.ts): snow, night or off. Never set in production. */
  XMAS_PREVIEW?: string;
  /** Omen's own payer wallet for Wafermap checks (secret, wrangler secret put WAFERMAP_PAYER_KEY; wafermap.ts). Unset = no checks. */
  WAFERMAP_PAYER_KEY?: string;
  /** Omen's identity wallet, the agentWallet of ERC-8004 agent 26927, for signing in to Tokyo Futuro's Paper Exchange (tokyo.ts; tools/setup-tokyo-wallet.sh). Holds no funds. Unset = no paper trades. */
  TOKYO_KEY?: string;
  /** The key alerts are signed with (secret, a JWK; push.ts; tools/setup-alerts.sh). Unset = no alerts. Changing it ends every subscription. */
  ALERTS_KEY?: string;
}

/** How long holders have a scan's calls before they are public. */
const EARLY_SEC = 30 * 60;
/** SQL for a call that is not public yet; its one bind is publicCutoff(). heldUntil() is the same test on a row. */
const HELD = `COALESCE(public_at - ${EARLY_SEC}, CASE WHEN source = 'scan' THEN at END, 0) >= ?`;
/** When a call opens to everyone, or null when it already is for this cutoff. */
const heldUntil = (c: { source: string; at: number; public_at?: number | null }, cutoff: number): number | null => {
  const opens = c.public_at ?? (c.source === 'scan' ? c.at + EARLY_SEC : 0);
  return opens - EARLY_SEC >= cutoff ? opens : null;
};
const WEEK_SEC = 7 * 86_400;
// Rounds run Monday 00:00 UTC to Monday 00:00 UTC (1970-01-05 was a Monday).
const ROUND_EPOCH = 4 * 86_400;
const MIN_VOTE_LIQUIDITY = 25_000;
// StudioRegistry (replaced StudioLauncher on 7 Nov 2026).
const LAUNCHER = '0xDFFcc4E9cA3B19deEd7c25088F16431F2FA64cA3';
// tokenOfAgent(bytes32), with the agent id left-aligned in the word.
const TOKEN_OF_AGENT = `0x76f54c07${AGENT.slice(2).padEnd(64, '0')}`;

// Asks spend Omen's credits, so they are few: a call younger than FRESH_SEC is
// shown instead of a new one, and each visitor and the whole site have a cap.
const FRESH_SEC = 30 * 60;
const PENDING_SEC = 4 * 60;
const PER_VISITOR_HOUR = 3;
const PER_DAY = 30;

const now = () => Math.floor(Date.now() / 1000);
const json = (body: unknown, status = 200, maxAge = 0) =>
  Response.json(body, { status, headers: { 'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store' } });

/** Serve a GET from the edge cache for ttl seconds. */
async function cached(req: Request, ctx: ExecutionContext, ttl: number, make: () => Promise<Response>): Promise<Response> {
  const key = new Request(req.url);
  const hit = await caches.default.match(key);
  // A hit comes back with the zone's Browser Cache TTL (4 h) in its headers:
  // set ours again, or browsers keep a stale answer for hours.
  if (hit) {
    const out = new Response(hit.body, hit);
    out.headers.set('cache-control', `public, max-age=${ttl}`);
    return out;
  }
  const res = await make();
  if (res.ok) {
    const copy = new Response(res.clone().body, res);
    copy.headers.set('cache-control', `public, max-age=${ttl}`);
    ctx.waitUntil(caches.default.put(key, copy));
  }
  return res;
}

// ---- Standing and token ----

// Once launched the token never changes: keep it. Not launched yet: ask again after a minute.
let known: string | null = null;
let checked = 0;
async function launched(): Promise<string | null> {
  if (known) return known;
  if (Date.now() - checked < 60_000) return null;
  checked = Date.now();
  known = await token().catch(() => null);
  return known;
}

type Holder = { wallet: string; balance: number; holder: boolean };

/** The request's holder proof, with the wallet's $OMEN. Null without a proof or a token; 'invalid' for a bad proof. */
async function holderOf(req: Request): Promise<Holder | null | 'invalid'> {
  const proof = await readProof(req.headers.get('x-omen-holder'), AGENT, now());
  if (proof === null || proof === 'invalid') return proof;
  const tok = await launched();
  if (!tok) return null;
  const [balance] = await balances(tok, [proof.wallet]);
  return { wallet: proof.wallet, balance, holder: balance >= HOLDER_MIN };
}

/** Calls made at or after this are not public yet: holders' early window. Far future when nothing is held back. */
async function publicCutoff(req: Request): Promise<number> {
  if (!(await launched())) return Number.MAX_SAFE_INTEGER;
  const h = await holderOf(req).catch(() => null);
  return h && h !== 'invalid' && h.holder ? Number.MAX_SAFE_INTEGER : now() - EARLY_SEC;
}

// $OMEN, bound to Omen in StudioRegistry on 7 Nov 2026. A binding never
// changes, so it is kept here rather than read on every request.
const OMEN_TOKEN = '0xcf47ff6d4342a67d0535a08cadee6b2ea9e22e03';

async function token(): Promise<string | null> {
  if (OMEN_TOKEN) return OMEN_TOKEN;
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: LAUNCHER, data: TOKEN_OF_AGENT }, 'latest'] }),
  });
  const { result } = (await res.json()) as { result?: string };
  const addr = result && result.length >= 66 ? `0x${result.slice(-40)}` : null;
  return addr && !/^0x0{40}$/.test(addr) ? addr : null;
}

// Studio's runner blips now and then (its enclave gateway answers 502 for a
// moment). The last good card, up to CARD_STALE_MS old, stands in meanwhile.
const CARD_STALE_MS = 30 * 60_000;
const CARD_KEY = 'https://omenagent.com/__cache/studio-card';
let lastCard: { at: number; card: Record<string, any> } | null = null;

async function studioCard(): Promise<Record<string, any> | null> {
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((r) => setTimeout(r, 700));
    const card = (await fetch(`${STUDIO}/agents/${AGENT}/public`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Record<string, any> | null;
    if (card && card.id) {
      lastCard = { at: Date.now(), card };
      const copy = new Response(JSON.stringify(lastCard), { headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${CARD_STALE_MS / 1000}` } });
      await caches.default.put(CARD_KEY, copy).catch(() => {});
      return card;
    }
  }
  console.warn('[standing] studio card unavailable, using the last good one');
  if (!lastCard) {
    const hit = await caches.default.match(CARD_KEY).catch(() => undefined);
    lastCard = hit ? ((await hit.json().catch(() => null)) as typeof lastCard) : null;
  }
  return lastCard && Date.now() - lastCard.at < CARD_STALE_MS ? lastCard.card : null;
}

// Omen's credits: the USDG in its own wallet, which every model call is paid
// from. It ran dry twice (13 to 26 Nov, then near empty on 29 Nov), so the site
// shows how many runs are left, and the scan logs a warning when it gets low.
const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';
const DEFAULT_RUN_COST = 0.02;
const RECENT_RUNS = 6; // per_run follows the model Omen runs on now, not the one before
const LOW_DAYS = 2;
const MIN_SPAN_SEC = 6 * 3600; // a burn rate from less than this is noise

/**
 * Omen's credits from its Studio card: the balance, what a run costs lately,
 * and how long the balance lasts. Days come from everything the card shows
 * spent (scans, retries, Studio's own scheduled runs, asks, failed runs) over
 * the time it covers, so a pricier model or more failures shorten it at once.
 */
async function credits(agent: Record<string, any>): Promise<{ usdg: number; per_run: number; runs_left: number; per_day: number | null; days_left: number | null; low: boolean } | null> {
  if (typeof agent.address !== 'string') return null;
  const [usdg] = await balances(agent.chat?.token || USDG, [agent.address]).catch(() => [null]);
  if (usdg == null) return null;
  // The card's runs, newest first, spent in atomic USDG (6 decimals).
  const runs = ((agent.runs ?? []) as any[])
    .map((r) => ({ at: Number(r.at), spent: Number(r.spent) / 1e6 }))
    .filter((r) => r.spent > 0 && Number.isFinite(r.at))
    .sort((a, b) => b.at - a.at);
  const recent = runs.slice(0, RECENT_RUNS);
  const perRun = recent.length ? recent.reduce((a, r) => a + r.spent, 0) / recent.length : DEFAULT_RUN_COST;
  const runsLeft = Math.floor(usdg / perRun);
  const span = runs.length > 1 ? now() - runs[runs.length - 1].at : 0;
  const perDay = span >= MIN_SPAN_SEC ? runs.reduce((a, r) => a + r.spent, 0) / (span / 86400) : null;
  const daysLeft = perDay ? usdg / perDay : null;
  return {
    usdg: Math.round(usdg * 100) / 100,
    per_run: Math.round(perRun * 1000) / 1000,
    runs_left: runsLeft,
    per_day: perDay == null ? null : Math.round(perDay * 100) / 100,
    days_left: daysLeft == null ? null : Math.round(daysLeft * 10) / 10,
    low: daysLeft != null ? daysLeft < LOW_DAYS : runsLeft < LOW_DAYS * 6,
  };
}

async function standing(): Promise<Response> {
  const [agent, tok] = await Promise.all([studioCard(), token().catch(() => null)]);
  if (!agent) return json({ error: 'unavailable' }, 502);
  const fuel = await credits(agent);
  // Only what the pages show: runs without receipts, the standing, the token.
  const runs = (agent.runs ?? []).slice(0, 12).map((r: any) => ({ at: r.at, kind: r.kind, ok: r.ok, steps: r.steps }));
  return json({
    id: agent.id,
    status: agent.status,
    model: agent.model,
    stats: agent.stats,
    evaluation: agent.evaluation && { at: agent.evaluation.at, score: agent.evaluation.score, passed: agent.evaluation.passed },
    standing: agent.standing,
    runs,
    credits: fuel,
    token: tok,
    at: now(),
  });
}

// ---- Watchlist ----

type Added = { round: number; symbol: string; token: string; weight: number; voters: number; tally: string; at: number };

// Read from D1 at most once a minute per isolate; promote() clears it.
const LIST_MS = 60_000;
let listCache: { at: number; list: Watchlist; added: Added[] } | null = null;

/** The watchlist: the ten Omen started with, then each week's winner, oldest first. */
async function watchlist(env: Env): Promise<{ list: Watchlist; added: Added[] }> {
  if (listCache && Date.now() - listCache.at < LIST_MS) return listCache;
  const { results } = await env.DB.prepare('SELECT * FROM added ORDER BY round').all<Added>();
  const list: Watchlist = { ...STARTING_WATCHLIST };
  for (const a of results) list[a.symbol] = a.token;
  listCache = { at: Date.now(), list, added: results };
  return listCache;
}

/** A token's deepest pair on Robinhood Chain, or null. */
async function deepest(addr: string): Promise<any | null> {
  const res = await fetch(`https://api.dexscreener.com/tokens/v1/robinhood/${addr}`).catch(() => null);
  const pairs = res?.ok ? ((await res.json().catch(() => [])) as any[]) : [];
  return pairs.filter((p) => p.baseToken?.address?.toLowerCase() === addr.toLowerCase()).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0] ?? null;
}

/**
 * Add last week's winner to the watchlist, once. Counted at holders' balances
 * now, as the open round is, so tokens moved between wallets to vote twice
 * still count once. A winner that can no longer be called (its market under
 * MIN_VOTE_LIQUIDITY, or its ticker clashing with one already watched) gives
 * way to the next. Runs before each scan; a week already settled costs one read.
 */
async function promote(env: Env): Promise<void> {
  const r = round(now()) - 1;
  if (await env.DB.prepare('SELECT 1 FROM added WHERE round = ?').bind(r).first()) return;
  const { list } = await watchlist(env);
  const watched = new Set(Object.values(list).map((a) => a.toLowerCase()));
  const count = await tally(env, r, true);
  for (const c of count) {
    if (watched.has(c.token.toLowerCase()) || c.symbol in list || !TICKER.test(c.symbol)) continue;
    const best = await deepest(c.token);
    if ((best?.liquidity?.usd ?? 0) < MIN_VOTE_LIQUIDITY) {
      console.warn(`[promote] round ${r}: ${c.symbol} passed over, liquidity $${Math.round(best?.liquidity?.usd ?? 0)}`);
      continue;
    }
    const ok = await env.DB.prepare('INSERT OR IGNORE INTO added (round, symbol, token, weight, voters, tally, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(r, c.symbol, c.token, c.weight, c.voters, JSON.stringify(count), now()).run();
    listCache = null;
    if (ok.meta.changes) console.log(`[promote] round ${r}: ${c.symbol} (${c.token}) joins the watchlist with ${c.weight} $OMEN from ${c.voters} wallets`);
    return;
  }
}

// ---- Markets ----

type Market = { symbol: string; address: string; price: number | null; change_24h: number | null; change_1h: number | null; liquidity: number | null; volume: number | null; pair: string | null };

// DexScreener rate-limits (429) Cloudflare's shared egress, sometimes for hours
// (29 Nov 2026). So one answer is shared by every location through D1 (table
// `prices`) and fetched at most every FRESH_PAIRS_MS, and when DexScreener
// refuses, the last good answer, up to STALE_MS old, stands in with its time:
// the board shows "prices as of", never a blank table.
const FRESH_PAIRS_MS = 60_000;
const STALE_MS = 24 * 3600_000;
type Pairs = { at: number; key: string; pairs: any[] };
let lastPairs: Pairs | null = null;

/** The newest answer for this set of addresses: this isolate's, or the shared one in D1. */
async function keptPairs(env: Env, key: string): Promise<Pairs | null> {
  if (lastPairs?.key === key && Date.now() - lastPairs.at < FRESH_PAIRS_MS) return lastPairs;
  const row = await env.DB.prepare('SELECT at, pairs FROM prices WHERE key = ?').bind(key).first<{ at: number; pairs: string }>().catch(() => null);
  if (row && (lastPairs?.key !== key || row.at > lastPairs.at)) {
    const pairs = (() => {
      try {
        return JSON.parse(row.pairs);
      } catch {
        return null;
      }
    })();
    if (Array.isArray(pairs)) lastPairs = { at: row.at, key, pairs };
  }
  return lastPairs?.key === key ? lastPairs : null;
}

const SHARE_REFS_MS = 10 * 60_000;
const SHARE_WAIT_MS = 3000;

/**
 * The share price each stock token is held against (prices.ts), read again every
 * ten minutes and kept in state `share_refs`. When Yahoo does not answer in time,
 * the last known prices stand: only a gap of a quarter is refused, so a price
 * some days old still does.
 */
async function shareRefs(env: Env): Promise<Record<string, number>> {
  let known: { at: number; prices: Record<string, number> } = { at: 0, prices: {} };
  try {
    known = JSON.parse((await getState(env, 'share_refs')) ?? 'null') ?? known;
  } catch (e) {
    console.error('[prices] share_refs', e);
  }
  if (Date.now() - known.at < SHARE_REFS_MS) return known.prices;
  const read = await Promise.race([shares(Object.keys(STOCK)).catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), SHARE_WAIT_MS))]);
  if (!read?.size) return known.prices;
  const prices = { ...known.prices, ...Object.fromEntries([...read].map(([s, v]) => [s, v.price])) };
  await setState(env, 'share_refs', JSON.stringify({ at: Date.now(), prices })).catch((e) => console.error('[prices] keep', e));
  return prices;
}

// Kept per set of addresses: a token added to the watchlist is fetched at once.
async function dexPairs(env: Env, list: Watchlist): Promise<{ pairs: any[]; at: number } | null> {
  const addrs = Object.values(list);
  const key = addrs.map((a) => a.toLowerCase()).sort().join(',');
  const kept = await keptPairs(env, key);
  if (kept && Date.now() - kept.at < FRESH_PAIRS_MS) return kept;
  for (let i = 0; i < 2; i++) {
    if (i) await new Promise((r) => setTimeout(r, 500));
    const res = await fetch(`https://api.dexscreener.com/tokens/v1/robinhood/${addrs.join(',')}`, { headers: { accept: 'application/json', 'user-agent': 'omenagent.com' } }).catch(() => null);
    if (!res?.ok) {
      console.warn(`[markets] dexscreener ${res?.status ?? 'unreachable'} try=${i}`);
      if (res?.status === 429) break; // a retry half a second later only adds to the limit
      continue;
    }
    const read = await res.json().catch(() => null);
    if (Array.isArray(read) && read.length) {
      const { kept: pairs, refused } = soundPairs(read, list, await shareRefs(env));
      for (const x of refused) console.error(`[prices] refused ${x.symbol} at $${x.price}: its share is $${x.share}`);
      lastPairs = { at: Date.now(), key, pairs };
      await env.DB.prepare('INSERT INTO prices (key, at, pairs) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET at = excluded.at, pairs = excluded.pairs')
        .bind(key, lastPairs.at, JSON.stringify(pairs))
        .run()
        .catch((e) => console.error('[markets] keep', e));
      return lastPairs;
    }
  }
  if (kept && Date.now() - kept.at < STALE_MS) {
    console.warn(`[markets] serving prices ${Math.round((Date.now() - kept.at) / 60_000)} min old`);
    return kept;
  }
  return null;
}

/** Each watched token's deepest live pair, as Omen is told to read it. Null when DexScreener cannot be read. */
async function markets(env: Env, list: Watchlist): Promise<{ markets: Market[]; at: number } | null> {
  const got = await dexPairs(env, list);
  if (!got) return null;
  const { pairs } = got;
  const rows = Object.entries(list).map(([symbol, address]) => {
    const best = pairs
      .filter((p) => p.baseToken?.address?.toLowerCase() === address.toLowerCase())
      .filter((p) => (p.liquidity?.usd ?? 0) >= 5000 && Math.abs(p.priceChange?.h24 ?? 0) < 1000)
      .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
    return {
      symbol,
      address,
      price: best ? Number(best.priceUsd) : null,
      change_24h: best?.priceChange?.h24 ?? null,
      change_1h: best?.priceChange?.h1 ?? null,
      liquidity: best?.liquidity?.usd ?? null,
      volume: best?.volume?.h24 ?? null,
      pair: best?.url ?? null,
    };
  });
  return { markets: rows, at: Math.floor(got.at / 1000) };
}

// ---- Calls ----

type Row = Call & { id: number; at: number; source: string; headline: string | null; closed_at?: number | null; outcome?: 'hit' | 'invalidated' | 'expired' | null; close_price?: number | null; model?: string | null; public_at?: number | null };

/** A call against the price now: how far it moved, and whether it stands. */
function judged(c: Row, price: number | null) {
  // v2: a closed call is final, graded where it closed.
  if (c.closed_at != null && c.close_price != null && c.price != null) return { ...c, price_now: price, move: (c.close_price - c.price) / c.price, state: c.outcome, closed: true, ...(CORRECTIONS[c.id] ? { corrected: CORRECTIONS[c.id] } : {}) };
  if (price == null || c.price == null) return { ...c, price_now: price, move: null, state: null };
  const move = (price - c.price) / c.price;
  if (c.action === 'WAIT') return { ...c, price_now: price, move, state: null };
  const buy = c.action === 'BUY';
  // Only the price now is known, not the path: "invalidated" means beyond the level now.
  const broken = c.invalidation != null && (buy ? price <= c.invalidation : price >= c.invalidation);
  const state = broken ? 'invalidated' : Math.abs(move) < 0.005 ? 'flat' : (buy ? move : -move) > 0 ? 'working' : 'against';
  return { ...c, price_now: price, move, state };
}

async function calls(req: Request, env: Env, url: URL): Promise<Response> {
  const symbol = (url.searchParams.get('symbol') || '').toUpperCase();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 200);
  // Only the watchlist's tokens: calls kept from before a token left it are not shown.
  const { list } = await watchlist(env);
  const watched = Object.keys(list);
  const symbols = symbol ? watched.filter((s) => s === symbol) : watched;
  if (!symbols.length) return json({ calls: [], at: now() });
  const cutoff = await publicCutoff(req);
  const stmt = env.DB.prepare(
    `SELECT * FROM calls WHERE symbol IN (${symbols.map(() => '?').join(',')}) AND NOT (${HELD}) ORDER BY at DESC, id ASC LIMIT ?`,
  ).bind(...symbols, cutoff, limit);
  const [{ results }, live, held] = await Promise.all([
    stmt.all<Row>(),
    markets(env, list).catch(() => null),
    // What is held back right now, so the page can say when it opens.
    env.DB.prepare(`SELECT MIN(at) AS at, COUNT(*) AS n FROM calls WHERE source = 'scan' AND at >= ?`).bind(cutoff).first<{ at: number | null; n: number }>(),
  ]);
  const prices = new Map((live?.markets ?? []).map((m) => [m.symbol, m.price]));
  const early = held?.n ? { calls: held.n, public_at: (held.at ?? 0) + EARLY_SEC } : null;
  return json({ calls: results.map((c) => ({ ...judged(c, prices.get(c.symbol) ?? null), url: `https://omenagent.com/c/${c.id}` })), early, holder: cutoff === Number.MAX_SAFE_INTEGER && !!known, prices_at: live?.at ?? null, at: now() });
}

// ---- Holders ----

async function holderStatus(req: Request): Promise<Response> {
  const tok = await launched();
  const h = await holderOf(req);
  if (h === 'invalid') return json({ error: 'holder_invalid', message: 'That signature did not check out, or it is more than a day old. Sign again.' }, 400);
  return json({ token: tok, min: HOLDER_MIN, early_sec: EARLY_SEC, ...(h ? h : { wallet: null, balance: null, holder: false }), at: now() });
}

// ---- Alerts (alerts.ts, push.ts) ----

const pushKey = (env: Env): PushKey | null => (env.ALERTS_KEY ? (JSON.parse(env.ALERTS_KEY) as PushKey) : null);

/** Every five minutes, and right after a scan or a close. */
const ALERT_CRON = '*/5 * * * *';

async function tellPhones(env: Env): Promise<void> {
  const key = pushKey(env);
  if (!key) return;
  const out = await sendAlerts({
    db: env.DB,
    push: sender(key),
    holders: async (wallets) => {
      const tok = await launched();
      if (!tok) throw new Error('token unreadable');
      const has = await balances(tok, wallets);
      return new Set(wallets.filter((_, i) => has[i] >= HOLDER_MIN));
    },
    now: now(),
    earlySec: EARLY_SEC,
  });
  if (out !== 'nobody to tell' && out !== 'nothing new') console.log(`[alerts] ${out}`);
}

async function alertsApi(req: Request, env: Env, path: string): Promise<Response> {
  const key = pushKey(env);
  if (!key) return json({ error: 'unavailable', message: 'Alerts are not open yet.' }, 503);
  const symbols = Object.keys((await watchlist(env)).list);
  if (req.method === 'GET' && path === '/api/alerts') return json({ key: publicKey(key), symbols, early_sec: EARLY_SEC, min: HOLDER_MIN });
  if (path === '/api/alerts/code' && req.method === 'POST') {
    const h = await holderOf(req);
    if (h === 'invalid') return json({ error: 'holder_invalid', message: 'That signature did not check out, or it is more than a day old. Sign again.' }, 400);
    if (!h?.holder) return json({ error: 'not_a_holder', message: `This wallet holds under ${HOLDER_MIN.toLocaleString('en-US')} $OMEN.` }, 403);
    return json({ code: await makeCode(env.DB, h.wallet, now()) });
  }
  const body = (await req.json().catch(() => null)) as Record<string, any> | null;
  if (!body || typeof body !== 'object') return json({ error: 'bad_request' }, 400);
  const kept = (endpoint: unknown) => env.DB.prepare('SELECT * FROM push_subs WHERE endpoint = ?').bind(String(endpoint)).first<SubRow>();
  const shown = (s: { symbols: string | null; wallet: string | null } | null) => (s ? { on: true, symbols: s.symbols ? JSON.parse(s.symbols) : null, early: !!s.wallet } : { on: false });
  if (path === '/api/alerts/status' && req.method === 'POST') return json(shown(await kept(body.endpoint)));
  if (path !== '/api/alerts') return json({ error: 'not_found' }, 404);
  if (req.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(String(body.endpoint)).run();
    return json({ on: false });
  }
  if (req.method !== 'POST') return json({ error: 'not_found' }, 404);

  const sub = readSub(body.subscription);
  if (!sub) return json({ error: 'bad_subscription', message: 'This browser gave an address alerts cannot be sent to.' }, 400);
  const picked = Array.isArray(body.symbols) ? symbols.filter((s) => body.symbols.includes(s)) : null;
  if (picked && !picked.length) return json({ error: 'no_symbols', message: 'Pick at least one stock.' }, 400);
  const before = await kept(sub.endpoint);
  let wallet = before?.wallet ?? null;
  if (body.code) {
    wallet = await takeCode(env.DB, String(body.code), now());
    if (!wallet) return json({ error: 'bad_code', message: 'That code is wrong, used or more than ten minutes old. Get a new one.' }, 400);
  } else {
    const h = await holderOf(req).catch(() => null);
    if (h && h !== 'invalid' && h.holder) wallet = h.wallet;
  }
  if (!before) {
    const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subs').first<{ n: number }>())?.n ?? 0;
    if (n >= MAX_SUBS) return json({ error: 'full', message: 'Alerts are full right now. Try again later.' }, 503);
    // The first message goes out before anything is kept: an address that does not take it is not a browser.
    const hello = { title: 'Alerts are on', body: `${picked ? picked.join(', ') : 'Every stock on the watchlist'}. You will hear from me when I call BUY or SELL.`, url: '/alerts', tag: 'hello' };
    if ((await sender(key)(sub, hello, 600)) !== 'ok') return json({ error: 'push_refused', message: "Your browser's push service did not take the first message. Try again in a minute." }, 502);
  }
  const row = { symbols: picked && picked.length < symbols.length ? JSON.stringify(picked) : null, wallet };
  await env.DB.prepare(
    `INSERT INTO push_subs (endpoint, p256dh, auth, symbols, wallet, at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, symbols = excluded.symbols, wallet = excluded.wallet`,
  ).bind(sub.endpoint, sub.p256dh, sub.auth, row.symbols, row.wallet, now()).run();
  return json(shown(row));
}

const round = (t: number) => Math.floor((t - ROUND_EPOCH) / WEEK_SEC);
const roundStart = (r: number) => ROUND_EPOCH + r * WEEK_SEC;

type Vote = { wallet: string; token: string; symbol: string; weight: number };

/** A round's tally. The open round counts each voter at their balance now, so tokens moved to vote twice count once. */
async function tally(env: Env, r: number, live: boolean) {
  const { results } = await env.DB.prepare('SELECT wallet, token, symbol, weight FROM votes WHERE round = ?').bind(r).all<Vote>();
  let votes = results;
  if (live && votes.length) {
    const tok = await launched();
    if (tok) {
      const now = await balances(tok, votes.map((v) => v.wallet));
      votes = votes.map((v, i) => ({ ...v, weight: now[i] })).filter((v) => v.weight >= HOLDER_MIN);
    }
  }
  const by = new Map<string, { token: string; symbol: string; weight: number; voters: number }>();
  for (const v of votes) {
    const t = by.get(v.token) ?? { token: v.token, symbol: v.symbol, weight: 0, voters: 0 };
    t.weight += v.weight;
    t.voters += 1;
    by.set(v.token, t);
  }
  return [...by.values()].sort((a, b) => b.weight - a.weight);
}

async function votes(req: Request, env: Env): Promise<Response> {
  const t = now();
  const r = round(t);
  const h = await holderOf(req).catch(() => null);
  const wallet = h && h !== 'invalid' ? h.wallet : null;
  const [open, last, mine, { list, added }] = await Promise.all([
    tally(env, r, true),
    tally(env, r - 1, false),
    wallet ? env.DB.prepare('SELECT token, symbol FROM votes WHERE round = ? AND wallet = ?').bind(r, wallet).first<{ token: string; symbol: string }>() : null,
    watchlist(env),
  ]);
  // Last week's winner is the token added for it, once promote() has run.
  const won = added.find((a) => a.round === r - 1);
  return json({
    launched: !!(await launched()),
    round: r,
    opens: roundStart(r),
    closes: roundStart(r + 1),
    min: HOLDER_MIN,
    tally: open,
    // Once added, the count it was added on; before, the votes as cast.
    last: won
      ? { winner: { token: won.token, symbol: won.symbol, weight: won.weight, voters: won.voters }, added: true, tally: JSON.parse(won.tally) }
      : last.length ? { winner: last[0], added: false, tally: last } : null,
    watchlist: Object.keys(list),
    mine: mine ?? null,
    at: t,
  });
}

async function vote(req: Request, env: Env): Promise<Response> {
  if (!(await launched())) return json({ error: 'not_launched', message: 'Voting opens once $OMEN is launched.' }, 409);
  const h = await holderOf(req);
  if (!h) return json({ error: 'holder_required', message: 'Sign in with your wallet first.' }, 401);
  if (h === 'invalid') return json({ error: 'holder_invalid', message: 'That signature did not check out, or it is more than a day old. Sign again.' }, 400);
  if (!h.holder) return json({ error: 'below_min', message: `Voting takes at least ${HOLDER_MIN.toLocaleString('en-US')} $OMEN in this wallet.` }, 403);

  const body = (await req.json().catch(() => ({}))) as { token?: string };
  const addr = String(body.token || '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) return json({ error: 'invalid_token', message: 'Paste a token contract address on Robinhood Chain.' }, 400);
  const lower = addr.toLowerCase();
  const { list } = await watchlist(env);
  if (Object.values(list).some((a) => a.toLowerCase() === lower)) return json({ error: 'already_watched', message: 'Omen already covers that token.' }, 400);
  if (lower === known?.toLowerCase()) return json({ error: 'invalid_token', message: 'Omen does not call its own token.' }, 400);

  // A token Omen could actually read: a live pair with real liquidity.
  const best = await deepest(addr);
  if (!best) return json({ error: 'not_found', message: 'No market for that token on Robinhood Chain.' }, 400);
  const symbol = String(best.baseToken.symbol || '').toUpperCase().slice(0, 16);
  if (symbol === 'OFFROUTER') return json({ error: 'invalid_token', message: 'Omen does not call OFFROUTER, the token of OffRouter, which it is built on.' }, 400);
  if (symbol in list) return json({ error: 'already_watched', message: `Omen already calls a token named ${symbol}, so it could not tell the two apart.` }, 400);
  if (!TICKER.test(symbol)) return json({ error: 'invalid_token', message: `Omen cannot call a token named "${symbol}": it needs a plain ticker of letters and digits.` }, 400);
  if ((best.liquidity?.usd ?? 0) < MIN_VOTE_LIQUIDITY) return json({ error: 'too_thin', message: `Its market is too thin to call: under $${MIN_VOTE_LIQUIDITY.toLocaleString('en-US')} of liquidity.` }, 400);

  const t = now();
  await env.DB.prepare(
    `INSERT INTO votes (round, wallet, token, symbol, weight, at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (round, wallet) DO UPDATE SET token = excluded.token, symbol = excluded.symbol, weight = excluded.weight, at = excluded.at`,
  ).bind(round(t), h.wallet, addr, symbol, h.balance, t).run();
  return json({ ok: true, token: addr, symbol, weight: h.balance });
}

/** A target is kept only on the right side: above the price for a buy, below it for a sell, and with a horizon. */
function sideOk(c: Call): boolean {
  if (c.target == null || c.price == null || !c.horizon_sec) return false;
  return c.action === 'BUY' ? c.target > c.price : c.action === 'SELL' ? c.target < c.price : false;
}

async function save(env: Env, source: 'scan' | 'ask', answer: string, runAt: number | null, publicAt: number | null = null): Promise<Row[]> {
  const at = now();
  const head = headline(answer);
  const { list } = await watchlist(env);
  const read = parseAnswer(answer).filter((c) => c.symbol in list);
  // A price far from the token's live one is a misread pool, not a call: keep it out.
  // Where a stock token has no sound price, its share stands in for the check.
  const live = await markets(env, list).catch(() => null);
  const refs = await shareRefs(env);
  const { kept: parsed, dropped } = checkPrices(read, new Map(Object.keys(list).map((s) => [s, live?.markets.find((m) => m.symbol === s)?.price ?? refs[s] ?? null])));
  for (const d of dropped) console.error(`[${source}] dropped ${d.symbol} ${d.action}: read $${d.price}, live $${d.live}`);
  if (!parsed.length) return [];
  // Each BUY or SELL is checked through Wafermap (paid, wafermap.ts) before it is saved, so before it is public.
  const wafer = await waferChecks(env, parsed, list, at);
  // The model that made these calls, from Omen's card (cached for a while), for the bake-off.
  const model = ((await studioCard().catch(() => null))?.model as string | undefined) ?? null;
  const done = await env.DB.batch(
    parsed.map((c) =>
      env.DB.prepare(
        `INSERT INTO calls (at, source, run_at, symbol, action, price, change_24h, liquidity, volume, entry_lo, entry_hi, invalidation, conviction, why, risk, headline, target, horizon_sec, model, public_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(at, source, runAt, c.symbol, c.action, c.price, c.change_24h, c.liquidity, c.volume, c.entry_lo, c.entry_hi, c.invalidation, c.conviction, c.why, c.risk, head, sideOk(c) ? c.target : null, sideOk(c) ? c.horizon_sec : null, model, publicAt),
    ),
  );
  const ids = parsed.map((_, i) => Number(done[i]?.meta?.last_row_id ?? 0));
  if (wafer.length) await saveWaferChecks(env.DB, at, wafer.map((w) => ({ callId: ids[w.i], check: w.check })).filter((w) => w.callId > 0));
  // The real row id, so a call handed back (a paid ask's answer) links to its page.
  return parsed.map((c, i) => ({ ...c, id: ids[i], at, source, headline: head }));
}

/** Pay Wafermap for one check of each BUY or SELL in `parsed`, within the daily cap. Never throws; an unchecked call still goes out. */
async function waferChecks(env: Env, parsed: Call[], list: Watchlist, at: number): Promise<{ i: number; check: WaferCheck }[]> {
  if (!env.WAFERMAP_PAYER_KEY) return [];
  const want = parsed.map((c, i) => ({ c, i })).filter(({ c }) => c.action !== 'WAIT' && list[c.symbol]);
  if (!want.length) return [];
  const key = `wafermap_checks_${today()}`;
  const used = Number((await getState(env, key).catch(() => null)) ?? 0);
  const room = Math.max(0, WAFERMAP_DAILY_CHECKS - used);
  const go = want.slice(0, room);
  if (go.length) await setState(env, key, String(used + go.length)).catch(() => {});
  const skipped = want.slice(room).map(({ c, i }) => ({ i, check: { symbol: c.symbol, kind: 'stock-signal' as const, ok: false, premium_pct: null, level: null, summary: null, tx: null, usd: null, error: 'daily check cap reached' } }));
  const done = await Promise.all(
    go.map(async ({ c, i }) => {
      const pos = await checkFor(env.DB, c.symbol, at);
      const check = await buyCheck(env.WAFERMAP_PAYER_KEY!, c.symbol, list[c.symbol], pos?.status === 'listed');
      if (!check.ok) console.error(`[wafermap] ${c.symbol} ${check.kind}: ${check.error}`);
      return { i, check };
    }),
  );
  return [...done, ...skipped];
}

/** Octio calls made today (UTC), kept in D1 state, so the pilot key's daily cap holds across isolates. */
function octioCounter(env: Env) {
  return {
    async take(n: number): Promise<number> {
      const key = `octio_calls_${today()}`;
      const used = Number((await getState(env, key)) ?? 0);
      if (used + n > OCTIO_DAILY_CALLS) return 0;
      await setState(env, key, String(used + n));
      return n;
    },
  };
}

/** Every closed BUY and SELL, counted by action and conviction, for the brief. */
async function gradedCalls(db: D1Database, cutoff: number): Promise<Graded[]> {
  const { results } = await db.prepare(
    `SELECT action, conviction, COUNT(*) AS closed, SUM(outcome = 'hit') AS hit, SUM(outcome = 'invalidated') AS invalidated, SUM(outcome = 'expired') AS expired,
       AVG((close_price / price - 1) * CASE action WHEN 'BUY' THEN 1 ELSE -1 END) AS avg
     FROM calls WHERE closed_at IS NOT NULL AND close_price IS NOT NULL AND price > 0 AND action != 'WAIT' AND conviction IS NOT NULL AND NOT (${HELD})
     GROUP BY action, conviction`,
  ).bind(cutoff).all<Graded>();
  return results;
}

/**
 * v2: what a scan or an ask is told besides the chain: the real shares and the
 * US session, and Omen's own last calls on each token, as they went. Empty if
 * nothing can be read; the call still happens.
 */
/** `room`: characters left for the brief in the task (Studio refuses a task over about 4,000). */
async function brief(env: Env, list: Watchlist, only?: string, checks?: TokenCheck[], lean = false, room = TASK_ROOM): Promise<string> {
  try {
    const symbols = only ? [only] : Object.keys(list);
    const cutoff = only ? now() - EARLY_SEC : Number.MAX_SAFE_INTEGER;
    const [live, stock, recent, graded] = await Promise.all([
      markets(env, list).catch(() => null),
      shares(symbols),
      // An ask is not told of a call still with holders: its answer would repeat it.
      env.DB.prepare(`SELECT * FROM calls WHERE action != 'WAIT' AND symbol IN (${symbols.map(() => '?').join(',')}) AND NOT (${HELD}) ORDER BY at DESC LIMIT ?`)
        .bind(...symbols, cutoff, symbols.length * 6).all<Row>(),
      gradedCalls(env.DB, cutoff).catch(() => [] as Graded[]),
    ]);
    const prices = new Map((live?.markets ?? []).map((m) => [m.symbol, m.price]));
    const past: PastCall[] = recent.results.map((c) => {
      const j = judged(c, prices.get(c.symbol) ?? null);
      return { symbol: c.symbol, action: c.action, conviction: c.conviction, at: c.at, mark: markOf(j as Parameters<typeof markOf>[0]), gain: j.move == null ? null : c.action === 'BUY' ? j.move : -j.move };
    });
    const sub: Watchlist = only ? { [only]: list[only] } : list;
    // An ask uses the latest scan's issuer check of its token.
    const issuer = checks ?? (only ? [await checkFor(env.DB, only, now())].filter((c): c is TokenCheck => !!c) : []);
    // lean: without the outside data, for a retry after Studio refused the full task (invalid_task, 9 Dec 2026).
    const base = fitted((each) => briefing(sub, prices, stock, past, each), lean ? '' : checkLine(issuer), calibration(graded), room);
    const extra = lean ? '' : await octioLines(env.OCTIO_KEY, symbols, octioCounter(env), room - base.length - 1).catch(() => '');
    return [base, extra].filter(Boolean).join('\n');
  } catch (e) {
    console.error('[brief]', e);
    return '';
  }
}

/** One row in scan_runs per scan, for the bake-off. Never fails the scan. */
/** Studio refuses a task over about 4,000 characters with invalid_task (seen 9 Dec 2026: 4,208 refused, 2,936 taken). */
const TASK_MAX = 3800;
const TASK_ROOM = TASK_MAX - 600;

async function logScan(env: Env, model: string | null, code: string | null, calls: number, spent: number | null): Promise<void> {
  await env.DB.prepare('INSERT INTO scan_runs (at, model, ok, code, calls, spent) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(now(), model, calls > 0 ? 1 : 0, code, calls, spent)
    .run()
    .catch((e) => console.error('[scan] log', e));
}

/** `only`: the tokens to call, when not the whole watchlist. */
async function scan(env: Env, only?: string[]): Promise<void> {
  if (!env.OMEN_KEY) return;
  const { list: all } = await watchlist(env);
  const list: Watchlist = only ? Object.fromEntries(Object.entries(all).filter(([s]) => only.includes(s))) : all;
  const model = ((await studioCard().catch(() => null))?.model as string | undefined) ?? null;
  // Every token checked against its issuer's list first (Proof of Stock), kept for the call pages.
  const checks = await verifyTokens(list, now());
  await saveChecks(env.DB, checks);
  const rows = (await markets(env, list).catch(() => null))?.markets ?? [];
  // A full task Studio refused on cost in the last day goes straight to lean: each refusal costs 0.01 USDG and counts
  // as a failed run, which keeps paid asks resting (paidReady). The full task is tried again after a day.
  const startLean = now() - Number((await getState(env, 'scan_full_refused_at')) ?? 0) < 86_400;
  // In parts, each with its own retries (scan.ts). The lean task drops the outside data.
  const groups = parts(list);
  const r = await runParts(
    groups.map((sub) => {
      const data = dataLines(rows.filter((m) => sub[m.symbol]));
      const mine = checks.filter((c) => sub[c.symbol]);
      return {
        startLean,
        full: async () => scanTask(sub, await brief(env, sub, undefined, mine, false, TASK_MAX - scanTask(sub, '', data).length - 2), data),
        lean: async () => scanTask(sub, await brief(env, sub, undefined, mine, true, TASK_MAX - scanTask(sub, '', data).length - 2), data),
      };
    }),
    (task) => runTask(env.OMEN_KEY!, task),
    {
      sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
      clock: () => Date.now(),
      onFail: (code, lean) => (code === 'model_too_expensive' && !lean ? setState(env, 'scan_full_refused_at', String(now())).catch(() => {}) : undefined),
    },
  );
  await setState(env, 'scan_parts', `${new Date().toISOString().slice(0, 16)}Z ${r.answers.length}/${groups.length} parts in ${r.tries} tries${r.codes.length ? `, failed: ${r.codes.join(', ')}` : ''}`).catch(() => {});
  if (!r.answers.length) {
    const code = r.codes[0] ?? 'no_answer';
    console.error(`[scan] ${code}`);
    await setState(env, 'scan_last_error', `${code} at ${new Date().toISOString().slice(0, 16)}Z`).catch(() => {});
    await logScan(env, model, code, 0, r.spent);
    return fuelCheck(env);
  }
  const answer = joinAnswers(r.answers);
  const saved = await save(env, 'scan', answer, r.run_at);
  await logScan(env, model, saved.length ? (r.codes.length ? `partial_${r.codes[0]}` : null) : 'unreadable', saved.length, r.spent);
  // An answer with no call the parser can read is a format change to catch, not a quiet scan.
  if (!saved.length) {
    console.error(`[scan] no readable calls in a ${answer.length}-char answer: ${answer.slice(0, 300)}`);
    // Kept so the cause can be read later from D1 (state scan_last_answer); the logs do not last.
    await setState(env, 'scan_last_answer', `${new Date().toISOString().slice(0, 16)}Z ${answer.slice(0, 500)}`).catch(() => {});
    await setState(env, 'scan_last_error', `unreadable answer (${answer.length} chars) at ${new Date().toISOString().slice(0, 16)}Z`).catch(() => {});
  } else {
    console.log(`[scan] ${saved.length} calls`);
    // Fewer calls than tokens: keep the answer too, to see which were skipped or misread.
    const n = Object.keys(list).length;
    if (saved.length < n) await setState(env, 'scan_last_answer', `${new Date().toISOString().slice(0, 16)}Z ${saved.length}/${n} calls. ${answer.slice(0, 3000)}`).catch(() => {});
  }
  await fuelCheck(env);
  await syncChats(env).catch((e) => console.error('[usage] chats', e));
}

/** After each scan: say so, loudly, when Omen's credits run low, so it never goes quiet unnoticed again. Alerts at most once a day. */
async function fuelCheck(env: Env): Promise<void> {
  const agent = await studioCard().catch(() => null);
  const fuel = agent ? await credits(agent).catch(() => null) : null;
  if (!fuel?.low) return;
  const left = fuel.days_left != null ? `about ${fuel.days_left} days left at ${fuel.per_day} USDG a day` : `about ${fuel.runs_left} runs left`;
  const text = `Omen credits low: ${fuel.usdg} USDG, ${left}. Top up ${agent!.address} with USDG on Robinhood Chain.`;
  console.error(`[credits] ${text}`);
  const last = Number((await getState(env, 'credits_alert_at').catch(() => null)) ?? 0);
  if (now() - last < 86_400) return;
  await alert(env, text);
  await setState(env, 'credits_alert_at', String(now())).catch(() => {});
}

// ---- State and alerts ----

async function getState(env: Env, key: string): Promise<string | null> {
  return (await env.DB.prepare('SELECT value FROM state WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null;
}

async function setState(env: Env, key: string, value: string): Promise<void> {
  await env.DB.prepare('INSERT INTO state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(key, value).run();
}

/** Tell the owner: always in the logs as [alert], and on ALERT_WEBHOOK_URL when it is set. */
async function alert(env: Env, text: string): Promise<void> {
  console.error(`[alert] ${text}`);
  if (!env.ALERT_WEBHOOK_URL) return;
  const res = await fetch(env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, content: text }) }).catch((e) => e as Error);
  if (res instanceof Error || !res.ok) console.error('[alert] webhook failed', res instanceof Error ? res.message : res.status);
}

/**
 * Keep Omen on its planned model (OMEN_MODEL_PLAN, else OMEN_MODEL): checked with the grading cron, tried at most once an
 * hour while the card disagrees, and the owner is told how it went. A model
 * change resets Omen's judge score in Studio (HANDOFF.md): re-run it there.
 */
/** The model Omen should be on now: the latest OMEN_MODEL_PLAN entry that has started, else OMEN_MODEL. */
function plannedModel(env: Env, at = Date.now()): string | undefined {
  const due = (Array.isArray(env.OMEN_MODEL_PLAN) ? env.OMEN_MODEL_PLAN : [])
    .map((p) => ({ t: Date.parse(p.from), model: p.model?.trim() }))
    .filter((p) => p.model && Number.isFinite(p.t) && p.t <= at)
    .sort((a, b) => b.t - a.t);
  return due[0]?.model || env.OMEN_MODEL?.trim() || undefined;
}

async function syncModel(env: Env): Promise<void> {
  const want = plannedModel(env);
  if (!want || !env.OMEN_KEY) return;
  const card = await studioCard().catch(() => null);
  if (!card || card.model === want) return;
  const tried = Number((await getState(env, 'model_switch_at')) ?? 0);
  if (now() - tried < 3600) return;
  await setState(env, 'model_switch_at', String(now()));
  const res = await fetch(`${STUDIO}/agents/${AGENT}/config`, {
    method: 'POST',
    headers: { 'x-agent-key': env.OMEN_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ model: want }),
  }).catch((e) => e as Error);
  const body = res instanceof Error ? res.message : (await res.text().catch(() => '')).slice(0, 400);
  const ok = !(res instanceof Error) && res.ok;
  console.log(`[model] ${card.model} -> ${want}: ${ok ? 'ok' : 'failed'} ${res instanceof Error ? '' : res.status} ${body}`);
  lastCard = null;
  await alert(env, ok
    ? `Omen switched from ${card.model} to ${want}. Its judge score resets: re-run the evaluation in Studio. To go back: change OMEN_MODEL_PLAN in wrangler.jsonc and deploy.`
    : `Omen could not switch to ${want} (${res instanceof Error ? 'network' : res.status}): ${body}`);
}

/**
 * Keep Omen's per-call cap in Studio at OMEN_MAX_PER_CALL. Studio prices each model call up front (full input plus
 * the output allowance) and refuses one over the cap with model_too_expensive. The cap is set when an agent is made
 * and the Studio page has no field for it, so it is sent the way the page sends the daily limit (POST /settings).
 * Tried at most once an hour while Studio disagrees; the outcome is kept in state limit_sync.
 */
async function syncLimit(env: Env): Promise<void> {
  const usd = Number(env.OMEN_MAX_PER_CALL);
  if (!env.OMEN_KEY || !Number.isFinite(usd) || usd <= 0) return;
  const want = String(Math.round(usd * 1e6));
  const headers = { 'x-agent-key': env.OMEN_KEY, accept: 'application/json' };
  const read = async () => (await fetch(`${STUDIO}/agents/${AGENT}`, { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as Record<string, any> | null;
  const capOf = (a: Record<string, any> | null) => (a?.credits?.max_per_call != null ? String(a.credits.max_per_call) : null);
  const have = capOf(await read());
  if (have === want) return;
  const tried = Number((await getState(env, 'limit_sync_at')) ?? 0);
  if (now() - tried < 3600) return;
  await setState(env, 'limit_sync_at', String(now()));
  const res = await fetch(`${STUDIO}/agents/${AGENT}/settings`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ limits: { max_per_call: want } }),
  }).catch((e) => e as Error);
  const body = res instanceof Error ? res.message : (await res.text().catch(() => '')).slice(0, 300);
  const after = capOf(await read()) ?? '?';
  const line = `${new Date().toISOString().slice(0, 16)}Z ${have ?? '?'} -> ${want}: ${res instanceof Error ? 'network' : res.status} now=${after} ${body}`;
  console.log(`[limit] ${line}`);
  await setState(env, 'limit_sync', line);
  await alert(env, after === want ? `Omen's per-call cap in Studio is now $${usd}.` : `Omen's per-call cap could not be set to $${usd}: ${line}`);
}

/** Two scan slots in a row with no calls saved is an outage, not a blip: alert then, every third failed slot after, and once more when scans are back. */
const FAILS_TO_ALERT = 2;

async function slotDone(env: Env, ok: boolean): Promise<void> {
  const streak = Number((await getState(env, 'scan_fail_streak')) ?? 0);
  if (ok) {
    if (streak) await setState(env, 'scan_fail_streak', '0');
    if (streak >= FAILS_TO_ALERT) await alert(env, `Omen scans are back after ${streak} failed in a row.`);
    return;
  }
  const n = streak + 1;
  await setState(env, 'scan_fail_streak', String(n));
  if (n >= FAILS_TO_ALERT && (n - FAILS_TO_ALERT) % 3 === 0) {
    const why = (await getState(env, 'scan_last_error')) ?? 'no error recorded';
    await alert(env, `Omen has saved no calls for ${n} scans in a row (${n * 4} hours). Last error: ${why}. Check wrangler tail on omen-site, then Omen's runs in Studio (no_credits, model_402).`);
  }
}

/** /api/health: whether the scans are landing, for a quick look or an uptime monitor. 503 once FAILS_TO_ALERT slots in a row saved nothing. */
async function health(env: Env): Promise<Response> {
  const [last, streak, error, agent] = await Promise.all([
    env.DB.prepare(`SELECT MAX(at) AS at FROM calls WHERE source = 'scan'`).first<{ at: number | null }>(),
    getState(env, 'scan_fail_streak'),
    getState(env, 'scan_last_error'),
    studioCard().catch(() => null),
  ]);
  const fails = Number(streak ?? 0);
  const fuel = agent ? await credits(agent).catch(() => null) : null;
  const ok = fails < FAILS_TO_ALERT;
  return json({ ok, last_scan_at: last?.at ?? null, scans_failed_in_a_row: fails, last_error: error, credits: fuel, limits: await studioLimits(env).catch(() => null), at: now() }, ok ? 200 : 503);
}

/**
 * Omen's spend limits in Studio, read with its key: model_too_expensive means a single model call's worst case
 * (input plus its output budget) is over max_per_call. Only the limit numbers are returned, never the rest of the card.
 */
async function studioLimits(env: Env): Promise<Record<string, unknown> | null> {
  if (!env.OMEN_KEY) return null;
  const res = await fetch(`${STUDIO}/agents/${AGENT}`, { headers: { 'x-agent-key': env.OMEN_KEY } });
  if (!res.ok) return { status: res.status };
  const d = (await res.json().catch(() => null)) as Record<string, any> | null;
  const pick = (o: unknown) => Object.fromEntries(Object.entries((o && typeof o === 'object' ? o : {}) as Record<string, unknown>)
    .filter(([k, v]) => /max|spent|limit|budget|tokens|steps/i.test(k) && (typeof v === 'string' || typeof v === 'number')));
  return { credits: pick(d?.credits), limits: pick(d?.limits), settings: pick(d?.settings), top: pick(d) };
}

/** The retry cron, 15 minutes after each scan's (wrangler.jsonc). */
/** The scan's own cron. Any other one but GRADE_CRON only fills in what the last scan missed (the retry, 15 minutes later). */
const SCAN_CRON = '30 */4 * * *';

/**
 * Run the scan again if this slot's saved no calls: Studio fails now and then
 * (a stretch of failed runs on 8 Nov 2026 cost three scans), and one bad run
 * should not leave the board four hours stale. One retry per slot, so the
 * credits a broken stretch can burn stay small.
 */
async function retry(env: Env): Promise<void> {
  const lastScan = async () => (await env.DB.prepare(`SELECT MAX(at) AS at FROM calls WHERE source = 'scan'`).first<{ at: number | null }>())?.at ?? 0;
  // The tokens this slot has no call on yet: all of them when the scan failed, some when a part of it did.
  const missing = async () => {
    const { results } = await env.DB.prepare(`SELECT DISTINCT symbol FROM calls WHERE source = 'scan' AND at > ?`).bind(now() - 30 * 60).all<{ symbol: string }>();
    const got = new Set(results.map((c) => c.symbol));
    return Object.keys((await watchlist(env)).list).filter((s) => !got.has(s));
  };
  if (!(await missing()).length) return slotDone(env, true);
  // Studio refusing on cost (model_too_expensive) does not clear in 15 minutes, and each refusal still costs 0.01 USDG
  // that counts against the same spend (seen 10 Dec 2026, 20:30 and 20:45): wait for the next slot instead.
  if ((await getState(env, 'scan_last_error'))?.startsWith('model_too_expensive')) {
    console.warn('[scan] the scan saved no calls: Studio refused on cost, no retry');
    return slotDone(env, (await lastScan()) > now() - 30 * 60);
  }
  await promote(env).catch((e) => console.error('[promote]', e));
  const left = await missing();
  console.warn(`[scan] no call yet on ${left.join(', ')}: trying again`);
  await scan(env, left);
  // The slot is judged here, once the retry has had its go.
  await slotDone(env, (await lastScan()) > now() - 30 * 60);
}

// ---- Closing calls (v2) ----

/** The grading cron (wrangler.jsonc): every 15 minutes, close what has hit its target, broken its invalidation, or run out of time. */
const GRADE_CRON = '*/15 * * * *';

/**
 * Close the open v2 calls against the price now. A buy closes 'hit' at or above
 * its target and 'invalidated' at or below its invalidation; a sell the other
 * way round; either closes 'expired' at its horizon, at the price then. Checked
 * every 15 minutes, so a move that touches a level and comes back between two
 * checks is missed: the price is sampled, not watched tick by tick.
 */
async function closeCalls(env: Env): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT * FROM calls WHERE closed_at IS NULL AND target IS NOT NULL AND horizon_sec IS NOT NULL AND action != 'WAIT'`).all<Row>();
  if (!results.length) return;
  const { list } = await watchlist(env);
  const live = await markets(env, list).catch(() => null);
  if (!live) return console.warn('[close] no prices, nothing closed');
  // Stale prices close nothing: a level is judged only on a price from the last half hour.
  if (Date.now() / 1000 - live.at > 1800) return console.warn('[close] prices too old, nothing closed');
  const prices = new Map(live.markets.map((m) => [m.symbol, m.price]));
  const t = now();
  const shut: D1PreparedStatement[] = [];
  for (const c of results) {
    const p = prices.get(c.symbol);
    if (p == null || c.price == null) continue;
    const buy = c.action === 'BUY';
    const hit = buy ? p >= c.target! : p <= c.target!;
    const broken = c.invalidation != null && (buy ? p <= c.invalidation : p >= c.invalidation);
    const expired = t >= c.at + c.horizon_sec!;
    const outcome = hit ? 'hit' : broken ? 'invalidated' : expired ? 'expired' : null;
    if (!outcome) continue;
    // Graded as orders would fill: a hit at its target, an invalidation at its level, an expiry at the price then.
    const fill = outcome === 'hit' ? c.target! : outcome === 'invalidated' ? c.invalidation! : p;
    shut.push(env.DB.prepare('UPDATE calls SET closed_at = ?, outcome = ?, close_price = ? WHERE id = ? AND closed_at IS NULL').bind(t, outcome, fill, c.id));
    console.log(`[close] ${c.symbol} ${c.action} #${c.id} ${outcome} at ${fill} (price ${p})`);
  }
  if (shut.length) await env.DB.batch(shut);
}

/** Tokyo trades for everyone: none that gives away a call still with holders. */
async function tokyoPublic(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(`SELECT id FROM calls WHERE ${HELD}`).bind(now() - EARLY_SEC).all<{ id: number }>();
  return json(await tokyoView(env.DB, await getState(env, 'tokyo_identity'), now(), results.map((c) => c.id)));
}

/** Omen's open scan calls, traded on Tokyo Futuro's Paper Exchange (tokyo.ts). The last outcome is kept in state tokyo_last. */
async function tokyo(env: Env): Promise<void> {
  if (!env.TOKYO_KEY) return;
  let read: ReturnType<typeof shares> | null = null;
  const quotes = () => (read ??= shares(TOKYO_STOCKS));
  const out = await tradeTokyo({
    db: env.DB,
    key: env.TOKYO_KEY,
    state: { get: (k) => getState(env, k), set: (k, v) => setState(env, k, v) },
    marketOpen: async () => [...((await quotes().catch(() => null))?.values() ?? [])][0]?.open ?? null,
    sharePrice: async (s) => (await quotes().catch(() => null))?.get(s)?.price ?? null,
    waferOk: async (id) => !!(await waferCheckFor(env.DB, id))?.ok,
    now: now(),
  }).catch((e) => `error: ${e instanceof Error ? e.message : e}`);
  if (out !== 'market closed') console.log(`[tokyo] ${out}`);
  if (out !== 'market closed' && out !== 'nothing to do') await setState(env, 'tokyo_last', `${new Date().toISOString().slice(0, 16)}Z ${out}`.slice(0, 1000)).catch(() => {});
}

// ---- Ask ----

async function visitor(req: Request): Promise<string> {
  // The address with the day: enough for a rate limit, useless for anything else.
  const day = Math.floor(Date.now() / 86_400_000);
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${ip}|${day}|omen`));
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const REFUSED: Record<string, string> = {
  credits_daily_limit: 'Omen has used its allowance for today. It is back at 00:00 UTC.',
  credits_low: 'Omen is out of credits for now.',
  timeout: 'Omen took too long to answer. Try again in a minute.',
};

type Answer = Record<string, unknown>;
/** An ask's outcome: an answer now (with its HTTP status), or Omen at work on one. */
type Asked = { now: Answer; status: number } | { later: Promise<Answer> };

/**
 * Ask Omen for a fresh call on one token: the site's Quick ask and the MCP
 * tool both come here, under the same limits. Omen's work is kept alive with
 * waitUntil, so a caller that leaves still gets its call saved.
 */
/**
 * The call under FRESH_SEC old that can be handed back for this ask, and when the latest one still with holders opens.
 * A buyer may be handed a call made for another buyer, never a scan call that is still held.
 */
async function freshCall(req: Request, env: Env, symbol: string, t: number, paid: boolean): Promise<{ ready: Row | null; opens: number | null }> {
  const cutoff = await publicCutoff(req);
  const { results } = await env.DB.prepare('SELECT * FROM calls WHERE symbol = ? AND at > ? ORDER BY at DESC, id DESC').bind(symbol, t - FRESH_SEC).all<Row>();
  const opens = results.map((c) => heldUntil(c, cutoff)).find((o) => o != null) ?? null;
  if (paid) return { ready: results.find((c) => c.source === 'ask' || !heldUntil(c, cutoff)) ?? null, opens };
  return { ready: results[0] && !heldUntil(results[0], cutoff) ? results[0] : null, opens };
}

async function startAsk(req: Request, env: Env, ctx: ExecutionContext, raw: unknown, paid = false, taskMs?: number): Promise<Asked> {
  const done = (a: Answer, status = 200): Asked => ({ now: a, status });
  const symbol = String(raw || '').trim().replace(/^\$/, '').toUpperCase();
  const { list } = await watchlist(env);
  if (!(symbol in list)) return done({ error: 'unknown_symbol', message: `Omen calls ${Object.keys(list).join(', ')}.` }, 400);
  const t = now();

  const { ready, opens } = await freshCall(req, env, symbol, t, paid);
  if (ready) return done({ call: ready, fresh: true });
  // A call still in holders' early window: say when it opens, and do not spend credits making it again. A buyer gets
  // one of their own (owner's decision, 15 Dec 2026), kept off the public pages until that window ends.
  if (opens && !paid) return done({ early: true, symbol, public_at: opens });
  const pending = await env.DB.prepare('SELECT at FROM asks WHERE symbol = ? AND at > ? ORDER BY at DESC LIMIT 1').bind(symbol, t - PENDING_SEC).first<{ at: number }>();
  if (pending) return done({ pending: true, since: pending.at });

  const who = await visitor(req);
  const [mine, all] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM asks WHERE who = ? AND at > ?').bind(who, t - 3600).first<{ n: number }>(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM asks WHERE at > ?').bind(t - 86_400).first<{ n: number }>(),
  ]);
  // A paid ask skips the free limits: it pays for itself.
  const payable = env.FACILITATOR_URL ? ` Or pay ${inUsd(priceAt(now()))} USDG per call over x402: POST omenagent.com/api/ask.` : '';
  if (!paid && (mine?.n ?? 0) >= PER_VISITOR_HOUR) return done({ error: 'slow_down', message: `Three free asks an hour each. Read the calls below in the meantime.${payable}` }, 429);
  if (!paid && (all?.n ?? 0) >= PER_DAY) return done({ error: 'resting', message: `Omen has answered its free asks for today. Its scans carry on every four hours.${payable}` }, 429);
  if (!env.OMEN_KEY) return done({ error: 'unavailable', message: 'Asking is not open yet.' }, 503);
  await env.DB.prepare('INSERT INTO asks (who, symbol, at) VALUES (?, ?, ?)').bind(who, symbol, t).run();

  const later = (async (): Promise<Answer> => {
    try {
      const data = dataLines(((await markets(env, list).catch(() => null))?.markets ?? []).filter((m) => m.symbol === symbol));
      let r = await runTask(env.OMEN_KEY, askTask(symbol, list, await brief(env, list, symbol), data), taskMs);
      if (!r.ok && r.code === 'invalid_task') r = await runTask(env.OMEN_KEY, askTask(symbol, list, await brief(env, list, symbol, undefined, true), data), taskMs);
      if (!r.ok) return { error: r.code, message: REFUSED[r.code] || 'Omen could not answer just now. Try again shortly.' };
      let saved = await save(env, 'ask', r.answer, r.run_at, opens);
      let mine = saved.find((c) => c.symbol === symbol);
      // A call written under a head line of its own: read it again under the chain line the Worker gave it.
      if (!mine && data && /Call:/i.test(r.answer)) {
        saved = await save(env, 'ask', `${data}\n${r.answer.split('\n').filter((l) => !/^\s*[*_#\s]*[A-Z]{2,12}\b.*\$[\d.,]+/.test(l) || /Call:|Entry:|Why:|Risk:/i.test(l)).join('\n')}`, r.run_at, opens);
        mine = saved.find((c) => c.symbol === symbol);
      }
      if (!mine) await setState(env, 'ask_last_unreadable', `${new Date().toISOString().slice(0, 16)}Z ${symbol} ${r.answer.slice(0, 1500)}`).catch(() => {});
      return mine ? { call: mine, headline: headline(r.answer) } : { error: 'unreadable', message: 'Omen answered, but not in a form this page can show. Try again shortly.' };
    } catch {
      return { error: 'failed', message: 'Omen could not answer just now. Try again shortly.' };
    }
  })();
  ctx.waitUntil(later);
  return { later };
}

/** One JSON line at the end, with a blank line every few seconds while Omen works. */
function streamLine(ctx: ExecutionContext, line: Promise<Answer>, headers: Record<string, string> = {}): Response {
  const { readable, writable } = new TransformStream();
  const out = writable.getWriter();
  const enc = new TextEncoder();
  const beat = setInterval(() => out.write(enc.encode('\n')).catch(() => {}), 8000);
  ctx.waitUntil(
    line.then(async (l) => {
      clearInterval(beat);
      await out.write(enc.encode(JSON.stringify(l) + '\n'));
      await out.close();
    }),
  );
  return new Response(readable, { headers: { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', ...headers } });
}

/**
 * Where paid asks pay. Priors settles only to the wallet its merchant key was
 * registered with, and Omen's own wallet is an enclave key nobody can sign
 * with, so it is the builder's (PAY_TO), who tops Omen's credits up from it.
 * Without PAY_TO, Omen's own wallet from its Studio card.
 */
async function payTo(env: Env): Promise<string | null> {
  if (!env.FACILITATOR_URL) return null;
  if (env.PAY_TO && /^0x[0-9a-fA-F]{40}$/.test(env.PAY_TO)) return env.PAY_TO;
  const card = await studioCard().catch(() => null);
  return typeof card?.address === 'string' ? card.address : null;
}

/**
 * The paid endpoint, for x402 clients and directories (Priors, Autonomo):
 * without a payment and without a symbol it answers 402 with the terms; a
 * symbol is checked by paidReady first; with a payment it is a paid ask.
 * POST {"symbol": "NVDA"}, or GET ?symbol=NVDA.
 */
async function paidEndpoint(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const symbol = req.method === 'GET' ? url.searchParams.get('symbol') : ((await req.clone().json().catch(() => ({}))) as { symbol?: string }).symbol;
  const payment = readPayment(req);
  // No symbol and no payment is a directory probe (Autonomo, most x402
  // crawlers): it gets the 402 terms. A real ask names a symbol, and that
  // still meets paidReady first.
  const probe = !payment && !String(symbol ?? '').trim();
  // Refused here, before any payment is signed, is free for everyone: a call
  // that could not be delivered after signing counts against the listing (Octio).
  const notReady = probe ? null : await paidReady(req, env, symbol);
  if (notReady) return notReady;
  if (payment) return paidAsk(req, env, ctx, symbol, payment, { stream: false });
  const to = await payTo(env);
  if (!to) return json({ error: 'payments_unavailable', message: 'Paid asks are not open right now.' }, 503);
  return paymentRequired(to, 'payment_required', `A fresh call from Omen is ${inUsd(priceAt(now()))} USDG over x402, charged only when it is delivered.`);
}

/** The 402 at the price now (season.ts), with the usual price beside it while it is lower. */
const paymentRequired = (to: string, code: string, message: string): Response => {
  const amount = priceAt(now());
  return challenge(to, code, message, inUsd(amount) < PRICE_USD ? { regular_price: PRICE_USD } : {}, amount);
};

/** Studio notes that mean the model cannot run now, not that one answer went wrong. */
const DOWN_NOTES = /model_too_expensive|agents_unavailable|model_402|no_credits|credits_low|credits_daily_limit/;
const DOWN_WINDOW_SEC = 2 * 3600;

/**
 * Whether /api/ask/paid can deliver a call for this symbol now, checked before
 * the 402 so nobody signs a payment Omen cannot earn. Null = go ahead.
 *  - 400: not a watchlist symbol.
 *  - a public call under 30 minutes old: always ready, it is handed back.
 *  - a scan call still with holders does not stop a buyer: they get a call of
 *    their own (startAsk). Refusing here for 30 minutes after every scan made
 *    Octio's health checks pause the listing (14 Dec 2026).
 *  - 503 busy: an ask on this symbol is already running (clears in minutes).
 *  - 503 resting: credits low, the last two scans failed, or Studio's latest
 *    model run failed for want of the model (DOWN_NOTES), or two of the last
 *    three did, within two hours.
 * Each 503 carries Retry-After.
 */
async function paidReady(req: Request, env: Env, raw: unknown): Promise<Response | null> {
  const no = (status: number, error: string, message: string, retry?: number) =>
    Response.json({ error, message: `${message} Nothing was charged.` }, { status, headers: { 'cache-control': 'no-store', ...(retry ? { 'retry-after': String(retry) } : {}) } });
  const symbol = String(raw || '').trim().replace(/^\$/, '').toUpperCase();
  const { list } = await watchlist(env);
  if (!(symbol in list)) return no(400, 'unknown_symbol', `Send one of ${Object.keys(list).join(', ')} as symbol.`);
  const t = now();
  if ((await freshCall(req, env, symbol, t, true)).ready) return null;
  const pending = await env.DB.prepare('SELECT at FROM asks WHERE symbol = ? AND at > ? ORDER BY at DESC LIMIT 1').bind(symbol, t - PENDING_SEC).first<{ at: number }>();
  if (pending) return no(503, 'busy', `Omen is already making a ${symbol} call.`, Math.max(30, pending.at + PENDING_SEC - t));
  if (!env.OMEN_KEY) return no(503, 'resting', 'Paid asks are not open right now.', 3600);
  const [card, streak] = await Promise.all([studioCard().catch(() => null), getState(env, 'scan_fail_streak').catch(() => null)]);
  if (!card) return no(503, 'resting', 'Omen cannot be reached right now.', 300);
  if (Number(streak ?? 0) >= FAILS_TO_ALERT) return no(503, 'resting', 'Omen\'s model is not answering right now.', 900);
  const fuel = await credits(card).catch(() => null);
  if (fuel?.low) return no(503, 'resting', 'Omen is low on credits right now.', 3600);
  const model = ((card.runs ?? []) as any[])
    .filter((r) => r.kind !== 'chat' && Number(r.at) > t - DOWN_WINDOW_SEC)
    .sort((a, b) => Number(b.at) - Number(a.at))
    .slice(0, 3);
  const down = (r: any) => !r.ok && DOWN_NOTES.test(String(r.note ?? ''));
  if ((model[0] && down(model[0])) || model.filter(down).length >= 2) return no(503, 'resting', 'Omen\'s model is not answering right now.', 900);
  return null;
}

async function ask(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = (await req.json().catch(() => ({}))) as { symbol?: string };
  const payment = readPayment(req);
  if (payment) return paidAsk(req, env, ctx, body.symbol, payment);
  const asked = await startAsk(req, env, ctx, body.symbol);
  if ('now' in asked) {
    // Out of free asks: offer a paid one, over x402.
    const to = asked.status === 429 ? await payTo(env) : null;
    if (to) return paymentRequired(to, String(asked.now.error), String(asked.now.message));
    return json(asked.now, asked.status);
  }
  // Omen takes a minute or two: keep the line open with a blank line every few seconds.
  return streamLine(ctx, asked.later);
}

/** /api/ask/paid answers at once, never streamed: marketplaces in front of it (Octio) wait at most 120 s. */
const PAID_TASK_MS = 75_000;
const PAID_SETTLE_MS = 30_000;

/**
 * A paid ask: the payment is checked first, the free limits are skipped, and it
 * is settled when Omen delivers a call: a new one, or one under 30 minutes old
 * handed back instead of making it again. No call delivered (a holders-only
 * call, an ask already running, a failed answer) is not charged.
 *
 * stream: /api/ask keeps the line open with blank lines while Omen works and
 * always answers 200. /api/ask/paid (stream false) waits, bounded so the worst
 * case stays near 110 s, and answers 200 only with a call it was paid for, so a
 * marketplace never charges its buyer for nothing: 409 when no call could be
 * made now, 502 when Omen failed, both with nothing charged.
 */
/** A paid ask's answer, with the x402 receipt as PAYMENT-RESPONSE when it was charged. */
function paidJson(a: Answer, status: number): Response {
  const receipt = (a.payment as { receipt?: string } | undefined)?.receipt;
  const { public_at: _, ...call } = (a.call ?? {}) as Partial<Row>;
  return Response.json(a.call ? { ...a, call } : a, { status, headers: { 'cache-control': 'no-store', ...(receipt ? { 'PAYMENT-RESPONSE': receipt } : {}) } });
}

async function paidAsk(req: Request, env: Env, ctx: ExecutionContext, symbol: unknown, payment: Record<string, any>, { stream = true } = {}): Promise<Response> {
  const to = await payTo(env);
  if (!to || !env.FACILITATOR_URL) return json({ error: 'payments_unavailable', message: 'Paid asks are not open right now. Nothing was charged.' }, 503);
  const ours = termsFor(to, payment, now());
  const wrong = forUs(payment, ours);
  if (wrong) return paymentRequired(to, 'payment_invalid', `${wrong} Nothing was charged.`);
  const checked = await verify(facilitators(env.FACILITATOR_URL, env.FACILITATOR_KEY), payment, ours);
  if (!checked.ok) return paymentRequired(to, 'payment_invalid', `The payment did not check out (${checked.reason}). Nothing was charged.`);
  // One payment, one call: a second request with the same authorization stops here.
  const id = paymentId(payment);
  if (!id) return paymentRequired(to, 'payment_invalid', 'The payment has no readable payer or nonce. Nothing was charged.');
  if (!(await claimPayment(env.DB, id, now()))) return paymentRequired(to, 'payment_used', 'This payment is already in use for another ask. Sign a new one.');
  let asked: Asked;
  try {
    asked = await startAsk(req, env, ctx, symbol, true, stream ? undefined : PAID_TASK_MS);
  } catch (e) {
    await releasePayment(env.DB, id);
    throw e;
  }
  const charge = async (l: Answer): Promise<Answer> => {
    if (!l.call) {
      await releasePayment(env.DB, id);
      return { ...l, payment: { charged: 0, reason: 'no call delivered' } };
    }
    const s = await settle(checked.via, payment, ours, stream ? undefined : PAID_SETTLE_MS);
    if (!s.ok) {
      console.error(`[x402] settle failed: ${s.reason}`);
      return { ...l, payment: { charged: 0, reason: s.reason } };
    }
    console.log(`[x402] paid ask ${String(symbol)}${l.fresh ? ' (recent call)' : ''} via=${checked.via.name} payer=${s.payer} tx=${s.tx}`);
    track(env, ctx, 'ask_paid');
    return { ...l, payment: { charged: inUsd(ours.amount), asset: 'USDG', network: NETWORK, tx: s.tx, payer: s.payer, receipt: paymentResponse(s.tx, s.payer) } };
  };
  if ('now' in asked) {
    const a = await charge(asked.now);
    const paidFor = (a.payment as { charged: number }).charged > 0;
    const status = paidFor ? 200 : asked.status !== 200 ? asked.status : stream ? 200 : 409;
    return paidJson(a, status);
  }
  const line = asked.later.then(charge);
  if (stream) return streamLine(ctx, line);
  const a = await line;
  const paidFor = (a.payment as { charged: number }).charged > 0;
  return paidJson(a, paidFor ? 200 : 502);
}

/** The watchlist with each token's latest call against the price now. */
// ---- Usage ----

type Channel = 'ask' | 'ask_paid' | 'mcp' | 'a2a' | 'api' | 'page' | 'chat_open' | 'call_page' | 'chat'
  | 'replay_open' | 'replay_edit' | 'replay_inspect' | 'replay_csv';
const today = () => new Date().toISOString().slice(0, 10);

/** Count one use of a channel today (usage table): how many, never who. */
function track(env: Env, ctx: ExecutionContext, channel: Channel, n = 1): void {
  ctx.waitUntil(
    env.DB.prepare('INSERT INTO usage (day, channel, n) VALUES (?, ?, ?) ON CONFLICT (day, channel) DO UPDATE SET n = n + excluded.n')
      .bind(today(), channel, n)
      .run()
      .catch(() => {}),
  );
}

/**
 * Private chats happen on OffRouter Studio, not here: after each scan, count
 * the chat runs on Omen's card that are newer than the last one counted.
 */
async function syncChats(env: Env): Promise<void> {
  const card = await studioCard().catch(() => null);
  if (!card) return;
  const last = Number((await env.DB.prepare("SELECT value FROM state WHERE key = 'last_chat_at'").first<{ value: string }>())?.value ?? 0);
  const fresh = (card.runs ?? []).filter((r: any) => r.kind === 'chat' && r.at > last);
  if (!fresh.length) return;
  const byDay = new Map<string, number>();
  for (const r of fresh) {
    const d = new Date(r.at * 1000).toISOString().slice(0, 10);
    byDay.set(d, (byDay.get(d) ?? 0) + 1);
  }
  await env.DB.batch([
    ...[...byDay].map(([d, n]) => env.DB.prepare('INSERT INTO usage (day, channel, n) VALUES (?, ?, ?) ON CONFLICT (day, channel) DO UPDATE SET n = n + excluded.n').bind(d, 'chat', n)),
    env.DB.prepare("INSERT INTO state (key, value) VALUES ('last_chat_at', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(Math.max(...fresh.map((r: any) => r.at)))),
  ]);
}

/** How much Omen is used: all time and the last 7 days, by channel, and since when it is counted. */
async function usageView(env: Env): Promise<Response> {
  const [all, week, first] = await Promise.all([
    env.DB.prepare('SELECT channel, SUM(n) AS n FROM usage GROUP BY channel').all<{ channel: string; n: number }>(),
    env.DB.prepare('SELECT channel, SUM(n) AS n FROM usage WHERE day >= ? GROUP BY channel').bind(new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)).all<{ channel: string; n: number }>(),
    env.DB.prepare('SELECT MIN(day) AS day FROM usage').first<{ day: string | null }>(),
  ]);
  const asMap = (rows: { channel: string; n: number }[]) => Object.fromEntries(rows.map((r) => [r.channel, r.n]));
  // Before counting began: the Quick asks were already kept, one row each.
  const asksBefore = await env.DB.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT who) AS people FROM asks').first<{ n: number; people: number }>();
  return json({ counted_since: first?.day ?? today(), all_time: asMap(all.results), last_7_days: asMap(week.results), asks_kept: asksBefore, at: now() });
}

// ---- Call pages ----

/** omenagent.com/c/<id>: one call on its own page, made to be shared. */
async function sharedCall(req: Request, env: Env, ctx: ExecutionContext, id: number): Promise<Response> {
  const row = Number.isInteger(id) && id > 0 ? await env.DB.prepare('SELECT * FROM calls WHERE id = ?').bind(id).first<Row>() : null;
  const tpl = await (await env.ASSETS.fetch(new Request('https://omenagent.com/calls'))).text();
  const url = `https://omenagent.com/c/${id}`;
  const html = (main: string, title: string, desc: string, status = 200) =>
    new Response(callPage(tpl, { title, description: desc, url, main }), { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } });
  if (!row) return html('<main class="wrap page"><h1 class="page-title">Not found</h1><p class="page-lede">No call with that link. <a href="/calls">Every call →</a></p></main>', 'Omen: call not found', 'No call with that link.', 404);
  track(env, ctx, 'call_page');
  const opens = heldUntil(row, await publicCutoff(req));
  if (opens) return html(heldBody(row.symbol, opens), `Omen: a call on ${row.symbol}`, 'With $OMEN holders first, public soon.');
  const { list } = await watchlist(env);
  const live = await markets(env, list).catch(() => null);
  const price = live?.markets.find((m) => m.symbol === row.symbol)?.price ?? null;
  const c = { ...judged(row, price), check: await checkFor(env.DB, row.symbol, row.at), wafer: await waferCheckFor(env.DB, row.id), contract: await contractCheckFor(env.DB, row.symbol, row.at), quotable: quotable(row, now()), compute: COMPUTE_FOR.has(row.symbol) ? await h100(now(), ctx) : null, funding: await funding(row.symbol, now(), ctx) } as unknown as SharedCall;
  return html(callBody(c), callTitle(c), callDescription(c));
}

/**
 * /api/quote?call=<id>: a Stoa quote for an open BUY or SELL (stoa.ts). `quote`
 * is null for a call that is closed, a WAIT or still with holders, and when Stoa
 * has no route: the page then shows nothing.
 */
async function quote(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const id = Number(url.searchParams.get('call'));
  const row = Number.isInteger(id) && id > 0 ? await env.DB.prepare('SELECT * FROM calls WHERE id = ?').bind(id).first<Row>() : null;
  if (!row || !quotable(row, now()) || heldUntil(row, await publicCutoff(req))) return json({ quote: null });
  const { list } = await watchlist(env);
  const token = list[row.symbol];
  if (!token) return json({ quote: null });
  const side = row.action as 'BUY' | 'SELL';
  // One per token and side, not per call, and an empty answer is kept too: Stoa allows 60 requests a minute.
  const key = new Request(`https://omenagent.com/api/quote/${side}/${token.toLowerCase()}`);
  const hit = await caches.default.match(key);
  if (hit) return json(await hit.json());
  const live = await markets(env, list).catch(() => null);
  const price = live?.markets.find((m) => m.symbol === row.symbol)?.price ?? null;
  const body = { quote: await stoaQuote(side, row.symbol, token, price) };
  ctx.waitUntil(caches.default.put(key, json(body, 200, QUOTE_SEC)));
  return json(body);
}

// ---- Christmas (season.ts, xmas.ts) ----

const dressed = async (env: Env, season: Season | null, kind: string, o: { title: string; description: string; url: string; main: string }, status = 200): Promise<Response> => {
  const tpl = await (await env.ASSETS.fetch(new Request('https://omenagent.com/calls'))).text();
  const html = callPage(tpl, o).replace('data-page="call"', `data-page="${kind}"`);
  // A gift opens after the season too: its styles and script come with it, the theme does not.
  const page = season ? html : html.replace('</head>', '<link rel="stylesheet" href="/xmas.css"><script src="/xmas.js" defer></script></head>');
  return seasonal(new Response(page, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } }), season);
};

/** /nice: every closed call on the watchlist, by how it closed. */
async function niceList(env: Env, season: Season): Promise<Response> {
  const symbols = Object.keys((await watchlist(env)).list);
  const { results } = await env.DB.prepare(
    `SELECT id, symbol, action, conviction, price, close_price, outcome, closed_at FROM calls WHERE closed_at IS NOT NULL AND close_price IS NOT NULL AND price > 0 AND symbol IN (${symbols.map(() => '?').join(',')})`,
  ).bind(...symbols).all<Closed>();
  return dressed(env, season, 'nice', { title: 'Omen: Naughty or Nice', description: 'Every call Omen closed, on one of two lists. Parcels for the ones that hit their target, coal for the ones that broke.', url: 'https://omenagent.com/nice', main: listMain(results) });
}

/** /gift: the latest public call on each token, to wrap. */
async function giftMake(req: Request, env: Env, season: Season): Promise<Response> {
  const symbols = Object.keys((await watchlist(env)).list);
  const { results } = await env.DB.prepare(
    `SELECT * FROM calls WHERE id IN (SELECT MAX(id) FROM calls WHERE symbol IN (${symbols.map(() => '?').join(',')}) AND NOT (${HELD}) GROUP BY symbol) ORDER BY action = 'WAIT', at DESC, id`,
  ).bind(...symbols, await publicCutoff(req)).all<Row>();
  return dressed(env, season, 'gift', { title: 'Omen: gift a call', description: "Seal one of Omen's calls in wax and send it to someone.", url: 'https://omenagent.com/gift', main: giftPage(results as unknown as SharedCall[]) });
}

/** /gift/<id>: that call behind a seal. The same calls /c/<id> shows, on the same terms. */
async function giftOpen(req: Request, env: Env, id: number, season: Season | null): Promise<Response> {
  const row = id > 0 ? await env.DB.prepare('SELECT * FROM calls WHERE id = ?').bind(id).first<Row>() : null;
  const url = `https://omenagent.com/gift/${id}`;
  if (!row) return dressed(env, season, 'gift', { title: 'Omen: nothing inside', description: 'No call with that link.', url, main: '<main class="wrap page"><h1 class="page-title">Empty</h1><p class="page-lede">There is no call behind this link. <a href="/calls">Every call</a></p></main>' }, 404);
  const opens = heldUntil(row, await publicCutoff(req));
  if (opens) return dressed(env, season, 'gift', { title: 'Omen: a sealed call', description: 'Not public yet.', url, main: heldBody(row.symbol, opens) });
  const { list } = await watchlist(env);
  const price = (await markets(env, list).catch(() => null))?.markets.find((m) => m.symbol === row.symbol)?.price ?? null;
  const c = { ...judged(row, price), check: await checkFor(env.DB, row.symbol, row.at), wafer: await waferCheckFor(env.DB, row.id), contract: await contractCheckFor(env.DB, row.symbol, row.at) } as unknown as SharedCall;
  return dressed(env, season, 'gift', { title: 'A call from Omen, sealed', description: 'Someone sent you a call. Break the seal to read it.', url, main: giftMain(c, !!season) });
}

// ---- Record ----

type Tally = { trades: number; working: number; against: number; flat: number; invalidated: number; unmarked: number };
const score = (): Tally => ({ trades: 0, working: 0, against: 0, flat: 0, invalidated: 0, unmarked: 0 });
/** The live mark for any call: a closed v2 call counts by how it closed (an expiry by its final move). */
const markOf = (c: { state?: string | null; closed?: boolean; action: string; move: number | null }): string | null => {
  if (!c.closed) return c.state ?? null;
  if (c.state === 'hit') return 'working';
  if (c.state === 'invalidated') return 'invalidated';
  const gain = c.move == null ? 0 : c.action === 'BUY' ? c.move : -c.move;
  return Math.abs(gain) < 0.005 ? 'flat' : gain > 0 ? 'working' : 'against';
};
const count = (t: Tally, state: string | null) => {
  t.trades++;
  if (state === 'working' || state === 'against' || state === 'flat' || state === 'invalidated') t[state]++;
  else t.unmarked++;
};

/**
 * The scorecard: every public call on the watchlist, marked the way /api/calls
 * marks them (judged, against the price now), then counted: by action, by token,
 * by conviction, and the best and worst buys and sells as they stand. Waits are
 * counted, not marked. Calls on tokens that left the watchlist keep their pages
 * and are only counted, in off_list. `missing` is the call numbers with no row.
 */
type ModelClosed = { closed: number; hit: number; invalidated: number; expired: number; avg_return: number | null };

/**
 * The model bake-off, one row a model: how many of its scans gave calls, what
 * it spent, what a trade call cost, and how its closed calls did. Scans are
 * counted from 8 Dec 2026 (scan_runs). Calls from before 8 Dec are Gemma's v2
 * calls, under 'untracked': trade calls only (its waits carry no model), no scan counts.
 */
async function bakeoffView(env: Env, closed: Record<string, ModelClosed>) {
  const [runs, made] = await Promise.all([
    env.DB.prepare(`SELECT model, COUNT(*) AS scans, SUM(ok) AS readable, SUM(spent) AS spent, MIN(at) AS first, MAX(at) AS last FROM scan_runs GROUP BY model`)
      .all<{ model: string | null; scans: number; readable: number; spent: number | null; first: number; last: number }>()
      .catch(() => ({ results: [] as { model: string | null; scans: number; readable: number; spent: number | null; first: number; last: number }[] })),
    env.DB.prepare(`SELECT model, COUNT(*) AS calls, SUM(CASE WHEN action != 'WAIT' AND target IS NOT NULL THEN 1 ELSE 0 END) AS trades, MIN(at) AS first, MAX(at) AS last FROM calls WHERE source = 'scan' AND (model IS NOT NULL OR target IS NOT NULL) GROUP BY model`)
      .all<{ model: string | null; calls: number; trades: number; first: number; last: number }>(),
  ]);
  const keys = new Set<string>([...runs.results.map((r) => r.model ?? 'untracked'), ...made.results.map((m) => m.model ?? 'untracked'), ...Object.keys(closed)]);
  const r2 = (n: number | null, d = 2) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);
  const models = [...keys].map((model) => {
    const run = runs.results.find((r) => (r.model ?? 'untracked') === model);
    const mk = made.results.find((m) => (m.model ?? 'untracked') === model);
    const c = closed[model];
    const trades = mk?.trades ?? 0;
    const spent = run?.spent ?? null;
    return {
      model,
      since: Math.min(run?.first ?? Infinity, mk?.first ?? Infinity) === Infinity ? null : Math.min(run?.first ?? Infinity, mk?.first ?? Infinity),
      scans: run?.scans ?? null,
      readable: run?.readable ?? null,
      readable_rate: run?.scans ? r2(run.readable / run.scans) : null,
      spent: r2(spent, 3),
      calls: mk?.calls ?? 0,
      trades,
      per_trade: spent != null && trades ? r2(spent / trades, 4) : null,
      closed: c?.closed ?? 0,
      hit: c?.hit ?? 0,
      invalidated: c?.invalidated ?? 0,
      expired: c?.expired ?? 0,
      hit_rate: c?.closed ? r2(c.hit / c.closed) : null,
      avg_return: c?.avg_return == null ? null : r2(c.avg_return, 4),
    };
  }).sort((a, b) => (a.since ?? 0) - (b.since ?? 0));
  return { now: plannedModel(env) ?? null, plan: Array.isArray(env.OMEN_MODEL_PLAN) ? env.OMEN_MODEL_PLAN : [], models };
}

/** Call numbers that have no row: each gap between one id and the next. */
const missingCalls = (db: D1Database) =>
  db.prepare('SELECT prev + 1 AS from_id, id - 1 AS to_id FROM (SELECT id, LAG(id, 1, 0) OVER (ORDER BY id) AS prev FROM calls) WHERE id > prev + 1 ORDER BY id LIMIT 50').all<{ from_id: number; to_id: number }>();

async function replayView(env: Env): Promise<Response> {
  const { list } = await watchlist(env);
  const symbols = Object.keys(list);
  const at = now();
  // Replay always uses the public book, even if a holder proof accompanies the request.
  const { results } = await env.DB.prepare(
    `SELECT id, at, source, symbol, action, conviction, price, closed_at, close_price, outcome
       FROM calls WHERE symbol IN (${symbols.map(() => '?').join(',')})
       AND action IN ('BUY','SELL') AND (target IS NOT NULL OR closed_at IS NOT NULL)
       AND NOT (${HELD}) ORDER BY at, id`
  ).bind(...symbols, at - EARLY_SEC).all<Pick<Row, 'id' | 'at' | 'source' | 'symbol' | 'action' | 'conviction' | 'price' | 'closed_at' | 'close_price' | 'outcome'>>();
  return json({
    at, symbols, stocks: symbols.filter(s => STOCK[s]),
    calls: results.map(c => CORRECTIONS[c.id] ? { ...c, corrected: CORRECTIONS[c.id].on } : c),
  });
}

async function recordView(req: Request, env: Env): Promise<Response> {
  const cutoff = await publicCutoff(req);
  const { list } = await watchlist(env);
  const symbols = Object.keys(list);
  const [{ results }, live, { results: gaps }, off] = await Promise.all([
    env.DB.prepare(`SELECT * FROM calls WHERE symbol IN (${symbols.map(() => '?').join(',')}) AND NOT (${HELD}) ORDER BY at ASC`)
      .bind(...symbols, cutoff)
      .all<Row>(),
    markets(env, list).catch(() => null),
    missingCalls(env.DB),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM calls WHERE symbol NOT IN (${symbols.map(() => '?').join(',')})`).bind(...symbols).first<{ n: number }>(),
  ]);
  const prices = new Map((live?.markets ?? []).map((m) => [m.symbol, m.price]));
  const calls = results.map((c) => judged(c, prices.get(c.symbol) ?? null));

  const all = score();
  const byAction: Record<'BUY' | 'SELL', Tally> = { BUY: score(), SELL: score() };
  const byConviction: Record<string, Tally> = {};
  const byToken = new Map<string, Tally & { calls: number; waits: number; last: { action: string; at: number } | null }>();
  let waits = 0;
  for (const s of symbols) byToken.set(s, { ...score(), calls: 0, waits: 0, last: null });
  for (const c of calls) {
    const t = byToken.get(c.symbol)!;
    t.calls++;
    t.last = { action: c.action, at: c.at };
    if (c.action === 'WAIT') {
      waits++;
      t.waits++;
      continue;
    }
    const mark = markOf(c as Parameters<typeof markOf>[0]);
    count(all, mark);
    count(byAction[c.action as 'BUY' | 'SELL'], mark);
    count(t, mark);
    const k = String(c.conviction ?? '?');
    count((byConviction[k] ??= score()), mark);
  }
  // As they stand: the move in the call's direction, so a falling price is a win for a sell.
  const signed = calls
    .filter((c) => c.action !== 'WAIT' && c.move != null)
    .map((c) => ({ id: c.id, symbol: c.symbol, action: c.action, conviction: c.conviction, price: c.price, price_now: c.price_now, at: c.at, state: c.state, move: c.move, gain: c.action === 'BUY' ? c.move! : -c.move! }))
    .sort((a, b) => b.gain - a.gain);
  // v2: the calls that have closed, graded once and for good.
  const closed = calls.filter((c) => (c as { closed?: boolean }).closed);
  // The paper book: $100 into every v2 call, in its direction, closed where the call closed.
  const STAKE = 100;
  const graded = { stake: STAKE, pnl: 0, curve: [] as { at: number; pnl: number }[], closed: closed.length, open: calls.filter((c) => c.action !== 'WAIT' && c.target != null && !(c as { closed?: boolean }).closed).length, hit: 0, invalidated: 0, expired: 0, avg_return: null as number | null, by_conviction: {} as Record<string, { closed: number; hit: number; invalidated: number; expired: number }>, by_model: {} as Record<string, { closed: number; hit: number; invalidated: number; expired: number; avg_return: number | null; sum: number }> };
  let sum = 0;
  for (const c of closed) {
    const o = c.outcome as 'hit' | 'invalidated' | 'expired';
    graded[o]++;
    const r = c.action === 'BUY' ? c.move! : -c.move!;
    sum += r;
    const k = String(c.conviction ?? '?');
    const b = (graded.by_conviction[k] ??= { closed: 0, hit: 0, invalidated: 0, expired: 0 });
    b.closed++;
    b[o]++;
    // The bake-off: each model on its own closed calls. Untracked = before 8 Dec 2026.
    const m = (graded.by_model[c.model ?? 'untracked'] ??= { closed: 0, hit: 0, invalidated: 0, expired: 0, avg_return: null, sum: 0 });
    m.closed++;
    m[o]++;
    m.sum += r;
    m.avg_return = m.sum / m.closed;
  }
  if (closed.length) graded.avg_return = sum / closed.length;
  let book = 0;
  for (const c of [...closed].sort((a, b) => (a.closed_at ?? 0) - (b.closed_at ?? 0))) {
    book += STAKE * (c.action === 'BUY' ? c.move! : -c.move!);
    graded.curve.push({ at: c.closed_at!, pnl: Math.round(book * 100) / 100 });
  }
  graded.pnl = Math.round(book * 100) / 100;
  const [bakeoff, issuer, contracts, scan_weeks] = await Promise.all([
    bakeoffView(env, graded.by_model), latestChecks(env.DB, list), latestContractChecks(env.DB),
    loadScanWeeks(env.DB, now()).catch(() => []),
  ]);
  return json({
    contract_checks: contracts.filter((e) => e.symbol in list).map(({ symbol, token, status, summary, contract, tried, limits, at }) => ({ symbol, token, status, summary, contract, tried, limits, at })),
    issuer_checks: issuer.map(({ symbol, token, status, issuer: by, imitates, checked_at, passport, at }) => ({ symbol, token, status, issuer: by, imitates, checked_at, passport, at })),
    since: calls[0]?.at ?? null,
    v2: { ...graded, bakeoff, scan_weeks },
    calls: calls.length,
    missing: gaps.flatMap((g) => Array.from({ length: Math.min(50, g.to_id - g.from_id + 1) }, (_, i) => g.from_id + i)),
    off_list: off?.n ?? 0,
    waits,
    trades: all,
    by_action: byAction,
    by_conviction: byConviction,
    by_token: [...byToken.entries()].map(([symbol, t]) => ({ symbol, ...t })).sort((a, b) => b.calls - a.calls),
    best: signed.slice(0, 3),
    worst: signed.slice(-3).reverse(),
    prices_at: live?.at ?? null,
    at: now(),
  });
}

async function marketsView(req: Request, env: Env): Promise<Response> {
  const cutoff = await publicCutoff(req);
  const { list } = await watchlist(env);
  const [live, { results }, gpu, perp] = await Promise.all([
    markets(env, list),
    env.DB.prepare(
      `WITH v AS (SELECT * FROM calls WHERE NOT (${HELD}))
       SELECT c.* FROM v c JOIN (SELECT symbol, MAX(at) AS at FROM v GROUP BY symbol) l ON c.symbol = l.symbol AND c.at = l.at`,
    ).bind(cutoff).all<Row>(),
    h100(now()),
    fundingAll(Object.keys(list), now()),
  ]);
  // No prices: an error, so the shared cache never keeps an empty table.
  if (!live) return json({ error: 'markets_unavailable' }, 503);
  const last = new Map(results.map((c) => [c.symbol, c]));
  // compute: FLOPX's GPU rental price; funding: Stockpit's 7-day perp funding. Both are background
  // for the reader, never an input to a call (flopx.ts, stockpit.ts).
  return json({ markets: live.markets.map((m) => ({ ...m, call: last.has(m.symbol) ? judged(last.get(m.symbol)!, m.price) : null, ...(gpu && COMPUTE_FOR.has(m.symbol) ? { compute: gpu } : {}), ...(perp.has(m.symbol) ? { funding: perp.get(m.symbol) } : {}) })), prices_at: live.at, at: now() });
}

async function watchlistView(env: Env): Promise<Response> {
  const { list, added } = await watchlist(env);
  const voted = new Map(added.map((a) => [a.symbol, a.round]));
  return json({ watchlist: Object.entries(list).map(([symbol, address]) => ({ symbol, address, voted_in: voted.has(symbol) ? roundStart(voted.get(symbol)! + 1) : null })), at: now() }, 200, 60);
}

/**
 * A fresh call, waited for: Omen's own answer, or, when someone asked about
 * the same token a moment ago, theirs, rather than spend credits twice.
 * For callers that hold the line (MCP, A2A); the site's page follows on its own.
 */
async function askAndWait(req: Request, env: Env, ctx: ExecutionContext, raw: unknown): Promise<Answer> {
  const asked = await startAsk(req, env, ctx, raw);
  if ('later' in asked) return asked.later;
  const since = asked.now.pending ? Number(asked.now.since) : 0;
  if (!since) return asked.now;
  const symbol = String(raw || '').trim().replace(/^\$/, '').toUpperCase();
  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 8000));
    const c = await env.DB.prepare(`SELECT * FROM calls WHERE symbol = ? AND at >= ? AND NOT (${HELD}) ORDER BY at DESC LIMIT 1`).bind(symbol, since, await publicCutoff(req)).first<Row>();
    if (c) return { call: c, headline: c.headline };
  }
  return { error: 'still_reading', message: 'Omen is still on it. Check its calls in a minute.' };
}

// ---- MCP ----

const NO_ARGS = { type: 'object', properties: {}, additionalProperties: false };
const READ = { readOnlyHint: true, openWorldHint: true };

/** The public API as MCP tools, for this request (its holder proof, its rate limit). */
function mcpTools(req: Request, env: Env, ctx: ExecutionContext): () => Promise<McpTool[]> {
  return async () => {
    const { list } = await watchlist(env);
    const symbol = { type: 'string', enum: Object.keys(list), description: 'A token on Omen\'s watchlist, by ticker.' };
    const body = async (res: Response) => (await res.json()) as Record<string, unknown>;
    return [
      {
        name: 'get_markets',
        title: 'Markets and latest calls',
        description: "Omen's watchlist live from DexScreener (price, 1h and 24h change, liquidity, volume, pair) with Omen's latest call on each token, judged against the price now.",
        inputSchema: NO_ARGS,
        annotations: READ,
        run: async () => body(await marketsView(req, env)),
      },
      {
        name: 'get_calls',
        title: 'Call history',
        description: "Omen's calls, newest first, each with price_now, move since the call and state (working, against, flat, invalidated). Since v2 a buy or sell also has target and horizon_sec, and once closed: closed true, outcome (hit, invalidated, expired), close_price, and its move fixed at the close. `early` counts scan calls still in holders' 30-minute window, left out here.",
        inputSchema: {
          type: 'object',
          properties: { symbol: { ...symbol, description: 'Only this token. Leave out for every token.' }, limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 } },
          additionalProperties: false,
        },
        annotations: READ,
        run: async (a) => {
          const u = new URL('https://omenagent.com/api/calls');
          if (a.symbol) u.searchParams.set('symbol', String(a.symbol));
          u.searchParams.set('limit', String(Math.min(50, Math.max(1, Math.floor(Number(a.limit)) || 10))));
          return body(await calls(req, env, u));
        },
      },
      {
        name: 'get_record',
        title: "Omen's record",
        description:
          "Omen's scorecard: every public call counted against the price now, by action, conviction and token, with the best and worst as they stand; " +
          'and since v2, its closed calls by outcome (hit, invalidated, expired), their average return, and a paper book ($100 into every closed call). `missing` lists call numbers that have no record; `off_list` counts calls on tokens no longer on the watchlist.',
        inputSchema: NO_ARGS,
        annotations: READ,
        run: async () => body(await recordView(req, env)),
      },
      {
        name: 'ask_omen',
        title: 'Ask Omen for a fresh call',
        description:
          'Have Omen read one token now and call it: BUY, SELL or WAIT, entry range, invalidation, conviction /5, why, risk. Takes one to two minutes. ' +
          'A call under 30 minutes old is returned instead of a new one. Free up to 3 asks an hour per user and 30 a day in all, so check get_calls first; past that, pay 0.05 USDG per call over x402 at POST https://omenagent.com/api/ask.',
        inputSchema: { type: 'object', properties: { symbol }, required: ['symbol'], additionalProperties: false },
        annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: true },
        slow: true,
        run: async (a) => askAndWait(req, env, ctx, a.symbol),
      },
      {
        name: 'get_watchlist',
        title: 'Watchlist',
        description: 'The tokens Omen calls, with their contracts on Robinhood Chain. voted_in is when a token joined by the weekly $OMEN holder vote; null for the ones it started with.',
        inputSchema: NO_ARGS,
        annotations: READ,
        run: async () => body(await watchlistView(env)),
      },
      {
        name: 'get_vote',
        title: 'This week\'s holder vote',
        description: "$OMEN holders' weekly vote on the next token Omen covers: the tally at holders' balances now, when it closes, and last week's winner. Voting itself needs a wallet signature, on omenagent.com/token.",
        inputSchema: NO_ARGS,
        annotations: READ,
        run: async () => body(await votes(req, env)),
      },
    ];
  };
}

// ---- Identity: A2A card and ERC-8004 ----

// ERC-8004's Identity Registry, at its usual address, on Robinhood Chain (chain 4663).
const ERC8004_REGISTRY = 'eip155:4663:0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
// Omen's agentId there, once its register(agentURI) transaction is mined. With it,
// this file and the token point at each other, which verifies the domain.
// Registered 10 Dec 2026 by the builder wallet, tx 0xd32dcb29046ad6b81fad7f70e2d417aa84fbd5e8d1a91bc1a00b31c785f00df8.
const ERC8004_AGENT_ID: number | null = 26927;

/** Omen's ERC-8004 registration file: what the registry's agentURI points to. */
function registration() {
  return {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'Omen',
    description:
      'A trading agent on Robinhood Chain, running in a hardware enclave on OffRouter. Every four hours it calls its watchlist of tokenized stocks and onchain tokens: BUY, SELL or WAIT, with an entry, a target, an invalidation, a deadline and a conviction, and grades every call when it closes, on a public record. Paid asks over x402 in USDG. Not financial advice.',
    image: 'https://omenagent.com/img/app-512.png',
    services: [
      { name: 'web', endpoint: 'https://omenagent.com/' },
      { name: 'A2A', endpoint: 'https://omenagent.com/.well-known/agent-card.json', version: '1.0' },
      { name: 'MCP', endpoint: 'https://omenagent.com/mcp', version: MCP_VERSIONS[0] },
      { name: 'OffRouter', endpoint: `https://offrouter.org/agents/${AGENT}` },
    ],
    x402Support: true,
    active: true,
    registrations: ERC8004_AGENT_ID == null ? [] : [{ agentId: ERC8004_AGENT_ID, agentRegistry: ERC8004_REGISTRY }],
  };
}

// ---- The week (week.ts) ----

/** One week of closed calls, as everyone sees it: never one still with holders. Null for a week that is not one. */
async function weekOf(env: Env, start: number | null) {
  if (start == null) return null;
  const { list } = await watchlist(env);
  return loadWeek(env.DB, Object.keys(list), start, now(), HELD, now() - EARLY_SEC);
}

async function weekPage(env: Env, asked: string | undefined, season: Season | null): Promise<Response> {
  const w = await weekOf(env, asked ? readWeek(asked, now()) : weekStart(now()));
  if (!w) return Response.redirect('https://omenagent.com/week', 302);
  const first = (await env.DB.prepare('SELECT MIN(closed_at) AS at FROM calls WHERE closed_at IS NOT NULL').first<{ at: number | null }>())?.at;
  const tpl = await (await env.ASSETS.fetch(new Request('https://omenagent.com/calls'))).text();
  const html = callPage(tpl, { title: weekTitle(w), description: weekDescription(w), url: `https://omenagent.com/week/${w.start}`, main: weekMain(w, first ? new Date(weekStart(first) * 1000).toISOString().slice(0, 10) : null) }).replace('data-page="call"', 'data-page="week"');
  return seasonal(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } }), season);
}

// ---- Market closed (closed.ts) ----

/** The board everyone sees: gaps now, and the public calls since the close. */
async function closedBoard(env: Env) {
  const { list } = await watchlist(env);
  const stocks = Object.keys(list).filter((s) => STOCK[s]);
  const t = now();
  const [live, sh] = await Promise.all([markets(env, list).catch(() => null), shares(stocks)]);
  if (!live || !sh.size) return null;
  const since = Math.min(...[...sh.values()].map((s) => s.last_at ?? t));
  const { results } = await env.DB.prepare(
    `SELECT id, symbol, action, conviction, at, target, invalidation, outcome FROM calls WHERE symbol IN (${stocks.map(() => '?').join(',')}) AND at >= ? AND NOT (${HELD}) ORDER BY at DESC, id DESC`,
  ).bind(...stocks, since, t - EARLY_SEC).all<BoardCall & { symbol: string }>();
  const tokens = new Map(live.markets.map((m) => [m.symbol, m.price]));
  // The one reopening known for sure: the holiday calendar (season.ts).
  const reopens = t >= CLOSES && t < REOPENS ? REOPENS : null;
  return buildBoard(stocks, tokens, sh, results, reopens, t);
}

async function closedPage(env: Env, season: Season | null): Promise<Response> {
  const b = await closedBoard(env);
  if (!b) return Response.redirect('https://omenagent.com/markets', 302);
  const tpl = await (await env.ASSETS.fetch(new Request('https://omenagent.com/calls'))).text();
  const html = callPage(tpl, { title: closedTitle(b), description: closedDescription(b), url: 'https://omenagent.com/closed', main: closedMain(b) }).replace('data-page="call"', 'data-page="closed"');
  return seasonal(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } }), season);
}

const wellKnown = (body: unknown) => Response.json(body, { headers: { ...A2A_CORS, 'cache-control': 'public, max-age=300' } });

// ---- Routing ----

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    useRpc(env.ROBINHOOD_RPC_URL);
    const url = new URL(req.url);
    if (url.hostname === 'www.omenagent.com') return Response.redirect(`https://omenagent.com${url.pathname}${url.search}`, 301);
    // The private chat has its own host; its page talks to OffRouter directly, never to this Worker.
    if (url.hostname === 'chat.omenagent.com') {
      if (url.pathname === '/' || url.pathname === '/chat') return env.ASSETS.fetch(new Request(new URL('/chat', url), req));
      if (url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);
      return env.ASSETS.fetch(req);
    }
    // The docs have their own host too: one page, its styles from omenagent.com.
    if (url.hostname === 'docs.omenagent.com') {
      if (url.pathname === '/' || url.pathname === '/docs') return env.ASSETS.fetch(new Request(new URL('/docs', url), req));
      return Response.redirect(`https://omenagent.com${url.pathname}${url.search}`, 302);
    }
    if (url.pathname === '/docs' && url.hostname === 'omenagent.com') return Response.redirect('https://docs.omenagent.com/', 302);
    if (url.pathname === '/chat' && url.hostname === 'omenagent.com') return Response.redirect('https://chat.omenagent.com/', 302);
    // The pages people open: counted, by channel only.
    const htmlGet = req.method === 'GET' && (req.headers.get('accept') ?? '').includes('text/html');
    if (htmlGet && url.hostname === 'chat.omenagent.com' && (url.pathname === '/' || url.pathname === '/chat')) track(env, ctx, 'chat_open');
    if (htmlGet && url.hostname === 'omenagent.com' && ['/', '/calls', '/markets', '/record', '/replay', '/ask', '/alerts', '/private', '/token'].includes(url.pathname)) track(env, ctx, 'page');
    const shared = /^\/c\/(\d+)$/.exec(url.pathname);
    // The site itself only: the chat app and the docs keep their own look.
    const season = url.hostname === 'omenagent.com' ? wants(url, env.XMAS_PREVIEW, now()) : null;
    if (shared && req.method === 'GET') return seasonal(await sharedCall(req, env, ctx, Number(shared[1])), season);
    // Christmas (season.ts). A gift keeps opening after the season; the two pages that make and list do not.
    const gift = /^\/gift\/(\d+)$/.exec(url.pathname);
    if (gift && req.method === 'GET') return await giftOpen(req, env, Number(gift[1]), season);
    if (season && req.method === 'GET' && url.pathname === '/gift') return await giftMake(req, env, season);
    if (season && req.method === 'GET' && url.pathname === '/nice') return await niceList(env, season);
    if (!season && req.method === 'GET' && (url.pathname === '/gift' || url.pathname === '/nice')) return Response.redirect('https://omenagent.com/record', 302);
    if ((url.pathname === '/mcp' || url.pathname === '/a2a') && req.method === 'POST') {
      const m = ((await req.clone().json().catch(() => null)) as { method?: string } | null)?.method ?? '';
      if (url.pathname === '/mcp' && m === 'tools/call') track(env, ctx, 'mcp');
      if (url.pathname === '/a2a' && /^(SendMessage|SendStreamingMessage|message\/send|message\/stream)$/.test(m)) track(env, ctx, 'a2a');
    }
    if (url.pathname === '/mcp') return await serveMcp(req, mcpTools(req, env, ctx), (p) => ctx.waitUntil(p));
    if (url.pathname === '/a2a')
      return await serveA2A(req, {
        tools: mcpTools(req, env, ctx),
        symbols: async () => Object.keys((await watchlist(env)).list),
        db: env.DB,
        waitUntil: (p) => ctx.waitUntil(p),
      });
    if (url.pathname.startsWith('/.well-known/') && req.method === 'OPTIONS') return new Response(null, { status: 204, headers: A2A_CORS });
    // What has shipped (changelog.ts): a page, and RSS at two addresses.
    if (url.hostname === 'omenagent.com' && (url.pathname === '/changelog.xml' || url.pathname === '/rss.xml')) {
      return new Response(changelogRss(now()), { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'public, max-age=300', 'access-control-allow-origin': '*' } });
    }
    if (url.hostname === 'omenagent.com' && (url.pathname === '/changelog' || url.pathname === '/changelog/')) {
      const tpl = await (await env.ASSETS.fetch(new Request('https://omenagent.com/calls'))).text();
      const html = callPage(tpl, { title: 'Changelog · Omen', description: 'What has shipped on Omen, dated in UTC.', url: 'https://omenagent.com/changelog', main: changelogMain(now()) }).replace('data-page="call"', 'data-page="changelog"');
      return seasonal(new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300' } }), season);
    }
    if (req.method === 'GET' && url.pathname === '/closed' && url.hostname === 'omenagent.com') {
      if (htmlGet) track(env, ctx, 'page');
      return await cached(req, ctx, 60, () => closedPage(env, season));
    }
    const week = /^\/week(?:\/([\d-]+))?\/?$/.exec(url.pathname);
    if (week && req.method === 'GET' && url.hostname === 'omenagent.com') {
      if (htmlGet) track(env, ctx, 'page');
      return await weekPage(env, week[1], season);
    }
    if (url.pathname === '/.well-known/agent-card.json') return wellKnown(agentCard('1.0'));
    if (url.pathname === '/.well-known/agent.json') return wellKnown(agentCard('0.3'));
    if (url.pathname === '/.well-known/agent-registration.json') return wellKnown(registration());
    if (!url.pathname.startsWith('/api/')) {
      if (!season || !htmlGet) return env.ASSETS.fetch(req);
      // Asked for whole, not "has it changed": the file has not, the season has.
      const whole = new Headers(req.headers);
      whole.delete('if-none-match');
      whole.delete('if-modified-since');
      return seasonal(await env.ASSETS.fetch(new Request(req.url, { headers: whole })), season, url.pathname === '/');
    }
    try {
      // API reads from outside the site (the site's own pages fetch with sec-fetch-site: same-origin).
      if (req.method === 'GET' && req.headers.get('sec-fetch-site') !== 'same-origin' && url.pathname !== '/api/usage') track(env, ctx, 'api');
      if (req.method === 'GET' && url.pathname === '/api/usage') return await cached(req, ctx, 60, () => usageView(env));
      if (req.method === 'GET' && url.pathname === '/api/tokyo') return await cached(req, ctx, 60, () => tokyoPublic(env));
      if (req.method === 'GET' && url.pathname === '/api/health') return await cached(req, ctx, 60, () => health(env));
      if (req.method === 'GET' && url.pathname === '/api/omen') return await cached(req, ctx, 60, standing);
      if (req.method === 'GET' && url.pathname === '/api/markets') {
        const make = () => marketsView(req, env);
        // Holders get their own, uncached: the shared cache only ever holds the public view.
        return req.headers.get('x-omen-holder') ? await make() : await cached(req, ctx, 30, make);
      }
      if (req.method === 'GET' && url.pathname === '/api/watchlist') return await watchlistView(env);
      if (url.pathname === '/api/lab') {
        return await labApi(req, env.DB, Object.keys((await watchlist(env)).list), now(), EARLY_SEC, pushKey(env));
      }
      if (req.method === 'GET' && url.pathname === '/api/replay') {
        return cached(new Request(url.origin + url.pathname), ctx, 60, () => replayView(env));
      }
      if (req.method === 'POST' && url.pathname === '/api/replay/event') {
        const event = url.searchParams.get('event');
        if (req.headers.get('origin') !== url.origin || req.headers.get('sec-fetch-site') !== 'same-origin') return json({ error: 'origin' }, 403);
        if (event !== 'open' && event !== 'edit' && event !== 'inspect' && event !== 'csv') return json({ error: 'event' }, 400);
        track(env, ctx, `replay_${event}`);
        return new Response(null, { status: 204 });
      }
      if (req.method === 'GET' && url.pathname === '/api/record') {
        const make = () => recordView(req, env);
        return req.headers.get('x-omen-holder') ? await make() : await cached(req, ctx, 60, make);
      }
      if (req.method === 'GET' && url.pathname === '/api/closed') {
        return await cached(req, ctx, 60, async () => {
          const b = await closedBoard(env);
          return b ? json(b) : json({ error: 'closed_unavailable', message: 'Token or share prices could not be read just now.' }, 503);
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/week') {
        return await cached(req, ctx, 60, async () => {
          const asked = url.searchParams.get('start');
          const w = await weekOf(env, asked ? readWeek(asked, now()) : weekStart(now()));
          return w ? json(w) : json({ error: 'bad_week', message: 'start is a Monday in UTC that has begun, such as 2026-12-14' }, 400);
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/calls') return await calls(req, env, url);
      if (req.method === 'GET' && url.pathname === '/api/quote') return await quote(req, env, ctx, url);
      if (req.method === 'POST' && url.pathname === '/api/ask') {
        track(env, ctx, 'ask');
        return await ask(req, env, ctx);
      }
      if ((req.method === 'POST' || req.method === 'GET') && url.pathname === '/api/ask/paid') return await paidEndpoint(req, env, ctx, url);
      if (url.pathname === '/api/alerts' || url.pathname.startsWith('/api/alerts/')) return await alertsApi(req, env, url.pathname);
      if (req.method === 'GET' && url.pathname === '/api/holder') return await holderStatus(req);
      if (req.method === 'GET' && url.pathname === '/api/holder/message') {
        // The exact text to sign, so the page needs no address checksum of its own.
        let wallet: string;
        try {
          wallet = getAddress(url.searchParams.get('wallet') || '');
        } catch {
          return json({ error: 'invalid_wallet' }, 400);
        }
        const issued = now();
        return json({ wallet, issued, message: holderMessage(AGENT, wallet, issued) });
      }
      if (req.method === 'GET' && url.pathname === '/api/votes') return await votes(req, env);
      if (req.method === 'POST' && url.pathname === '/api/vote') return await vote(req, env);
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: 'failed' }, 500);
    }
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    useRpc(env.ROBINHOOD_RPC_URL);
    const phones = () => tellPhones(env).catch((e) => console.error('[alerts]', e));
    if (event.cron === ALERT_CRON) {
      ctx.waitUntil(phones());
      ctx.waitUntil(watchlist(env).then(({ list }) => labSchedule(env.DB, Object.keys(list), now(), EARLY_SEC, pushKey(env)))
        .catch(() => console.error('[lab] scheduled check failed')));
      ctx.waitUntil(watchlist(env).then(({ list }) => archiveQuotes(env.DB, list, now(), EARLY_SEC))
        .catch(e => console.error('[replay quotes]', e)));
      return;
    }
    if (event.cron === GRADE_CRON) {
      ctx.waitUntil(syncModel(env).catch((e) => console.error('[model]', e)));
      ctx.waitUntil(syncLimit(env).catch((e) => console.error('[limit]', e)));
      // Once per key: does Octio take it? Kept in state octio_key_check (status, never the key).
      if (env.OCTIO_KEY) ctx.waitUntil((async () => {
        if (await getState(env, 'octio_key_check')) return;
        await setState(env, 'octio_key_check', `${new Date().toISOString().slice(0, 16)}Z ${await octioKeyCheck(env.OCTIO_KEY!)}`);
      })().catch((e) => console.error('[octio]', e)));
      // Enclaus contract check of the non-stock tokens, at most once a day each: off the scan, so it never holds one up.
      if (env.ENCLAUS_KEY) ctx.waitUntil((async () => {
        const { list } = await watchlist(env);
        const issuer = await latestChecks(env.DB, list);
        const take = async (n: number) => {
          const key = `enclaus_checks_${today()}`;
          const used = Number((await getState(env, key)) ?? 0);
          if (used + n > ENCLAUS_DAILY_CHECKS) return false;
          await setState(env, key, String(used + n));
          return true;
        };
        // Once: does the partner key work, and where are the limits? Kept in state enclaus_key_check (never the key).
        if (!(await getState(env, 'enclaus_key_check')) && (await take(1))) {
          await setState(env, 'enclaus_key_check', `${new Date().toISOString().slice(0, 16)}Z ${await enclausKeyCheck(env.ENCLAUS_KEY!, OMEN_TOKEN)}`);
        }
        await refreshContracts(env.DB, env.ENCLAUS_KEY, issuer, now(), take);
      })().catch((e) => console.error('[enclaus]', e)));
      // Calls close first, so a closed call's paper position on Tokyo closes in the same tick.
      return ctx.waitUntil(closeCalls(env).catch((e) => console.error('[close]', e)).then(() => Promise.all([tokyo(env), phones()])).then(() => undefined));
    }
    if (event.cron !== SCAN_CRON) return ctx.waitUntil(retry(env).catch((e) => console.error('[retry]', e)).then(phones));
    // A closed week's winner joins first, so this very scan calls it.
    ctx.waitUntil(promote(env).catch((e) => console.error('[promote]', e)).then(() => scan(env)).then(phones));
  },
};
