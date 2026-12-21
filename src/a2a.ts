// Omen as an A2A agent: its Agent Card, and omenagent.com/a2a (JSON-RPC).
//
// A2A v1.0 is served, and v0.3 alongside it, since many agents still speak it:
// the method's name tells them apart ("SendMessage" against "message/send"),
// and each is answered in its own shapes (ROLE_AGENT and {text}, against
// "agent" and {kind: "text"}). The card is at /.well-known/agent-card.json
// (v1.0) and, for older clients, /.well-known/agent.json (v0.3).
//
// Its skills are the MCP server's tools (mcp.ts), picked from a data part
// ({"skill": "ask_omen", "symbol": "NVDA"}) or read out of plain text. Only a
// fresh call takes long enough to be a task; everything else is a message back.
// The private chat is not here, for the same reason it is not on MCP.
import type { McpTool } from './mcp';

export const A2A_URL = 'https://omenagent.com/a2a';
const SITE = 'https://omenagent.com';

type V = '1.0' | '0.3';
type Data = Record<string, any>;

const SKILLS = [
  {
    id: 'get_markets',
    name: 'Market board',
    description: "Omen's watchlist on Robinhood Chain, live (price, 24h change, liquidity), with Omen's latest call on each token and how it is doing against the price now.",
    tags: ['markets', 'robinhood-chain', 'tokenized-stocks', 'prices'],
    examples: ["What's on Omen's board?", 'How are the markets?'],
  },
  {
    id: 'get_calls',
    name: 'Call history',
    description: "Omen's past calls, newest first, for one token or all: BUY, SELL or WAIT with entry, invalidation, conviction, and the move since.",
    tags: ['calls', 'signals', 'history', 'track-record'],
    examples: ["Omen's calls on NVDA", 'Show the last 10 calls'],
  },
  {
    id: 'get_record',
    name: 'Track record',
    description: "Omen's scorecard: every call counted against the price now, by action, conviction and token; and since v2, its closed calls (target hit, invalidated, expired), their average return and a paper book. Lists any call number that is missing.",
    tags: ['track-record', 'performance', 'accountability'],
    examples: ["How good are Omen's calls?", "What's Omen's record?"],
  },
  {
    id: 'ask_omen',
    name: 'Fresh call',
    description: 'Omen reads one watchlist token now and calls it: BUY, SELL or WAIT, entry range, invalidation, conviction out of 5, why and the risk. Takes one to two minutes; free up to 3 an hour per caller and 30 a day in all (past that, pay 0.05 USDG over x402 at POST https://omenagent.com/api/ask), and a call under 30 minutes old comes back instead.',
    tags: ['call', 'signal', 'trading', 'analysis'],
    examples: ['Give me a fresh call on TSLA', '{"skill": "ask_omen", "symbol": "GOOGL"}'],
  },
  {
    id: 'get_watchlist',
    name: 'Watchlist',
    description: 'The tokens Omen calls, with their contracts on Robinhood Chain, and which ones $OMEN holders voted in.',
    tags: ['watchlist', 'tokens'],
    examples: ['Which tokens does Omen cover?'],
  },
  {
    id: 'get_vote',
    name: 'Holder vote',
    description: "This week's $OMEN holder vote on the next token Omen covers: the tally, when it closes, last week's winner.",
    tags: ['governance', 'vote', 'omen-token'],
    examples: ["What's winning this week's vote?"],
  },
];

const DESCRIPTION =
  'A trading agent on Robinhood Chain that runs in a hardware enclave on OffRouter. Every four hours it calls its watchlist of tokenized stocks and onchain tokens: BUY, SELL or WAIT, with an entry, a target, an invalidation, a horizon and a conviction. Every call is kept, and since v2 each buy or sell closes once, graded: target hit, invalidated or expired. Not financial advice.';

const COMMON = {
  name: 'Omen',
  description: DESCRIPTION,
  // Omen is its own product; OffRouter, which it runs on, is named in the description.
  provider: { organization: 'Omen', url: SITE },
  version: '1.0.0',
  documentationUrl: 'https://docs.omenagent.com/#a2a',
  iconUrl: `${SITE}/img/app-512.png`,
  defaultInputModes: ['text/plain', 'application/json'],
  defaultOutputModes: ['text/plain', 'application/json'],
};

/** The Agent Card: v1.0, or the v0.3 shape for /.well-known/agent.json. */
export function agentCard(v: V): Data {
  if (v === '0.3')
    return {
      ...COMMON,
      protocolVersion: '0.3.0',
      url: A2A_URL,
      preferredTransport: 'JSONRPC',
      capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
      skills: SKILLS,
    };
  return {
    ...COMMON,
    supportedInterfaces: [
      { url: A2A_URL, protocolBinding: 'JSONRPC', protocolVersion: '1.0' },
      { url: A2A_URL, protocolBinding: 'JSONRPC', protocolVersion: '0.3' },
    ],
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    skills: SKILLS,
  };
}

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, a2a-version, a2a-extensions, x-omen-holder',
};

// ---- Reading a request ----

type Pick = { skill: string; args: Data };

/** Which skill a message asks for: a data part's "skill", or what its text says. */
export function pickSkill(parts: any[], symbols: string[]): Pick {
  for (const p of parts ?? []) {
    const d = p?.data ?? (p?.kind === 'data' ? p.data : undefined);
    if (d && typeof d === 'object' && typeof d.skill === 'string' && SKILLS.some((s) => s.id === d.skill)) {
      const { skill, ...args } = d;
      return { skill, args };
    }
  }
  const text = (parts ?? []).map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join(' ');
  const words = text.toUpperCase().replace(/\$/g, ' ').split(/[^A-Z0-9]+/);
  const symbol = symbols.find((s) => words.includes(s));
  const lower = text.toLowerCase();
  if (/\bvot(e|es|ing)\b/.test(lower)) return { skill: 'get_vote', args: {} };
  if (/\bwatchlist\b|\bwhich tokens\b|\bcover\b/.test(lower)) return { skill: 'get_watchlist', args: {} };
  if (symbol && /\b(fresh|new|now|latest read|ask|re-?read|right now)\b/.test(lower)) return { skill: 'ask_omen', args: { symbol } };
  if (symbol) return { skill: 'get_calls', args: { symbol, limit: 3 } };
  if (/\b(track record|record|score|scorecard|win rate|how good|accuracy|performance)\b/.test(lower)) return { skill: 'get_record', args: {} };
  if (/\b(calls|history)\b/.test(lower)) return { skill: 'get_calls', args: { limit: 10 } };
  return { skill: 'get_markets', args: {} };
}

// ---- Writing an answer ----

const usd = (n: number | null | undefined) => (n == null ? '—' : n >= 1 ? `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${Number(n.toPrecision(4))}`);
const pct = (n: number | null | undefined) => (n == null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`);
const lvl = (n: number | null | undefined) => (n == null ? '—' : n >= 1 ? n.toFixed(2) : String(Number(n.toPrecision(3))));
const ago = (t: number) => {
  const s = Math.floor(Date.now() / 1000) - t;
  return s < 5400 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};

function callLine(c: Data): string {
  const target = c.target != null ? `, target ${lvl(c.target)}${c.horizon_sec ? ` within ${Math.round(c.horizon_sec / 3600)}h` : ''}` : '';
  const levels = c.action === 'WAIT' ? `watching ${lvl(c.entry_lo)}–${lvl(c.entry_hi)}` : `entry ${lvl(c.entry_lo)}–${lvl(c.entry_hi)}${target}, invalidation ${lvl(c.invalidation)}`;
  const since = c.closed
    ? `; closed ${c.outcome === 'hit' ? 'at its target' : c.outcome} at ${usd(c.close_price)} (${pct(c.move * 100)})`
    : c.price_now != null && c.move != null ? `; now ${usd(c.price_now)} (${pct(c.move * 100)})${c.state ? `, ${c.state}` : ''}` : '';
  return `${c.symbol}: ${c.action} at ${usd(c.price)} ${c.at ? ago(c.at) : ''} (${levels}, conviction ${c.conviction ?? '—'}/5)${since}`;
}

/** A skill's answer in words, for agents that read text rather than JSON. */
export function summary(skill: string, d: Data): string {
  if (typeof d.error === 'string') return d.message || d.error;
  const nfa = 'Not financial advice.';
  switch (skill) {
    case 'get_markets':
      return [
        "Omen's board, live on Robinhood Chain:",
        ...(d.markets ?? []).map((m: Data) => `${m.symbol} ${usd(m.price)} (24h ${pct(m.change_24h)})${m.call ? ` — last call ${m.call.action}${m.call.state ? `, ${m.call.state}` : ''}` : ''}`),
        nfa,
      ].join('\n');
    case 'get_calls':
      return [
        (d.calls ?? []).length ? "Omen's calls, newest first:" : 'No public calls yet.',
        ...(d.calls ?? []).map(callLine),
        d.early ? `${d.early.calls} newer scan call(s) are in $OMEN holders' 30-minute early window.` : '',
        nfa,
      ].filter(Boolean).join('\n');
    case 'ask_omen':
      if (d.early) return `Omen just called ${d.symbol} in its scan. $OMEN holders have it now; it is public at ${new Date(d.public_at * 1000).toISOString()}.`;
      if (!d.call) return 'Omen could not answer just now.';
      return [d.fresh ? `Omen called ${d.call.symbol} ${ago(d.call.at)}:` : d.headline || 'The omen:', callLine(d.call), d.call.why ? `Why: ${d.call.why}` : '', d.call.risk ? `Risk: ${d.call.risk}` : '', nfa].filter(Boolean).join('\n');
    case 'get_record': {
      const t = d.trades ?? {};
      const v = d.v2 ?? {};
      return [
        `Omen's record: ${d.calls} calls on its watchlist${d.missing?.length ? ` (missing: ${d.missing.map((n: number) => `#${n}`).join(', ')})` : ''}. Of ${t.trades} buys and sells, ${t.working} working, ${t.against} against, ${t.flat} flat, ${t.invalidated} invalidated against the price now.`,
        v.closed ? `Since v2, ${v.closed} calls closed: ${v.hit} hit their target, ${v.invalidated} invalidated, ${v.expired} expired; average ${pct((v.avg_return ?? 0) * 100)} at close. Paper book: ${v.pnl >= 0 ? '+' : '-'}$${Math.abs(v.pnl).toFixed(2)} on $${v.closed * v.stake}.` : v.open ? `Since v2, ${v.open} calls are open; none closed yet.` : '',
        `Full scorecard: ${SITE}/record.`,
        nfa,
      ].filter(Boolean).join('\n');
    }
    case 'get_watchlist':
      return ['Omen calls:', ...(d.watchlist ?? []).map((w: Data) => `${w.symbol} ${w.address}${w.voted_in ? ' (voted in by $OMEN holders)' : ''}`)].join('\n');
    case 'get_vote': {
      const tally = (d.tally ?? []).map((t: Data) => `${t.symbol} ${Math.round(t.weight).toLocaleString('en-US')} $OMEN (${t.voters} wallets)`);
      return [
        `This week's $OMEN holder vote closes ${new Date(d.closes * 1000).toISOString()}.`,
        tally.length ? `Tally: ${tally.join('; ')}.` : 'No votes yet this week.',
        d.last?.winner ? `Last week: ${d.last.winner.symbol}${d.last.added ? ' won and joined the watchlist' : ' won'}.` : '',
        `Holders vote at ${SITE}/token#vote.`,
      ].filter(Boolean).join('\n');
    }
  }
  return JSON.stringify(d);
}

// ---- The wire, in either version ----

const STATES = { working: 'TASK_STATE_WORKING', completed: 'TASK_STATE_COMPLETED', failed: 'TASK_STATE_FAILED', rejected: 'TASK_STATE_REJECTED' } as const;
type State = keyof typeof STATES;

const textPart = (v: V, text: string) => (v === '1.0' ? { text } : { kind: 'text', text });
const dataPart = (v: V, data: Data) => (v === '1.0' ? { data, mediaType: 'application/json' } : { kind: 'data', data });

function agentMessage(v: V, contextId: string, parts: Data[], taskId?: string): Data {
  const m: Data = { messageId: crypto.randomUUID(), contextId, role: v === '1.0' ? 'ROLE_AGENT' : 'agent', parts };
  if (taskId) m.taskId = taskId;
  if (v === '0.3') m.kind = 'message';
  return m;
}

/** A row from a2a_tasks, as a Task. */
export type TaskRow = { id: string; context_id: string; skill: string; state: string; result: string | null; created: number; updated: number };

function task(v: V, t: TaskRow): Data {
  const state = t.state as State;
  const result = t.result ? (JSON.parse(t.result) as Data) : null;
  const words = result ? summary(t.skill, result) : 'Omen is reading the market.';
  const out: Data = {
    id: t.id,
    contextId: t.context_id,
    status: {
      state: v === '1.0' ? STATES[state] : state,
      message: agentMessage(v, t.context_id, [textPart(v, words)], t.id),
      timestamp: new Date(t.updated * 1000).toISOString(),
    },
  };
  if (result && state === 'completed') out.artifacts = [{ artifactId: `${t.id}-call`, name: 'call', parts: [textPart(v, words), dataPart(v, result)] }];
  if (v === '0.3') out.kind = 'task';
  return out;
}

// ---- Serving ----

export type A2AContext = {
  tools: () => Promise<McpTool[]>;
  symbols: () => Promise<string[]>;
  db: D1Database;
  waitUntil: (p: Promise<unknown>) => void;
};

const rpc = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...CORS, 'cache-control': 'no-store' } });
const ok = (id: unknown, result: unknown) => rpc({ jsonrpc: '2.0', id, result });
const err = (id: unknown, code: number, message: string, status = 200) => rpc({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, status);

const V1 = new Set(['SendMessage', 'SendStreamingMessage', 'GetTask', 'ListTasks', 'CancelTask', 'SubscribeToTask', 'GetExtendedAgentCard']);
const now = () => Math.floor(Date.now() / 1000);
const WEEK = 7 * 86_400;

export async function serveA2A(req: Request, c: A2AContext): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response(`Omen A2A: POST JSON-RPC here. Agent Card: ${SITE}/.well-known/agent-card.json`, { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } });

  let m: Data;
  try {
    m = await req.json();
  } catch {
    return err(null, -32700, 'Parse error', 400);
  }
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return err(m?.id, -32600, 'Invalid Request', 400);
  const v: V = V1.has(m.method) ? '1.0' : '0.3';
  const header = (req.headers.get('a2a-version') || '').trim();
  if (header && !/^(0\.3|1\.0)(\.\d+)?$/.test(header)) return err(m.id, -32009, `A2A version ${header} is not supported; Omen speaks 1.0 and 0.3.`);
  const p = (m.params ?? {}) as Data;

  switch (m.method) {
    case 'SendMessage':
    case 'message/send':
      return send(m.id, v, p, c);
    case 'GetTask':
    case 'tasks/get': {
      const t = await c.db.prepare('SELECT * FROM a2a_tasks WHERE id = ?').bind(String(p.id ?? '')).first<TaskRow>();
      return t ? ok(m.id, task(v, t)) : err(m.id, -32001, 'Task not found');
    }
    case 'CancelTask':
    case 'tasks/cancel': {
      const t = await c.db.prepare('SELECT id FROM a2a_tasks WHERE id = ?').bind(String(p.id ?? '')).first();
      return t ? err(m.id, -32002, 'A call Omen has started cannot be cancelled.') : err(m.id, -32001, 'Task not found');
    }
    case 'GetExtendedAgentCard':
    case 'agent/getAuthenticatedExtendedCard':
      return err(m.id, -32007, 'Omen has no extended card.');
    case 'SendStreamingMessage':
    case 'message/stream':
    case 'SubscribeToTask':
    case 'tasks/resubscribe':
      return err(m.id, -32004, 'Omen does not stream. Send the message with SendMessage, then GetTask.');
    default:
      if (V1.has(m.method) || m.method.includes('/')) return err(m.id, -32004, `${m.method} is not supported.`);
      return err(m.id, -32601, `Method not found: ${m.method}`);
  }
}

async function send(id: unknown, v: V, p: Data, c: A2AContext): Promise<Response> {
  const msg = p.message as Data | undefined;
  if (!msg || !Array.isArray(msg.parts)) return err(id, -32602, 'params.message with parts is required.');
  const contextId = typeof msg.contextId === 'string' && msg.contextId ? msg.contextId : crypto.randomUUID();
  const { skill, args } = pickSkill(msg.parts, await c.symbols());
  const tool = (await c.tools()).find((t) => t.name === skill)!;
  const run = () =>
    tool.run(args).catch((e) => {
      console.error('[a2a]', skill, e);
      return { error: 'failed', message: 'Omen could not answer just now. Try again shortly.' };
    });

  // Quick skills: a message back.
  if (!tool.slow) {
    const d = await run();
    return ok(id, v === '1.0' ? { message: agentMessage(v, contextId, [textPart(v, summary(skill, d)), dataPart(v, d)]) } : agentMessage(v, contextId, [textPart(v, summary(skill, d)), dataPart(v, d)]));
  }

  // A fresh call: a task, waited for unless the caller asked to return at once.
  const t: TaskRow = { id: crypto.randomUUID(), context_id: contextId, skill, state: 'working', result: null, created: now(), updated: now() };
  await c.db.batch([
    c.db.prepare('DELETE FROM a2a_tasks WHERE created < ?').bind(now() - WEEK),
    c.db.prepare('INSERT INTO a2a_tasks (id, context_id, skill, state, result, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(t.id, t.context_id, t.skill, t.state, null, t.created, t.updated),
  ]);
  const work = run().then(async (d) => {
    // Turned away (the limits, an unknown token) is rejected; Omen failing is failed.
    const state: State = typeof d.error !== 'string' ? 'completed' : ['slow_down', 'resting', 'unknown_symbol', 'unavailable'].includes(d.error) ? 'rejected' : 'failed';
    Object.assign(t, { state, result: JSON.stringify(d), updated: now() });
    await c.db.prepare('UPDATE a2a_tasks SET state = ?, result = ?, updated = ? WHERE id = ?').bind(t.state, t.result, t.updated, t.id).run();
    return t;
  });
  c.waitUntil(work);
  const back = p.configuration?.returnImmediately === true || p.configuration?.blocking === false;
  const out = task(v, back ? t : await work);
  return ok(id, v === '1.0' ? { task: out } : out);
}
