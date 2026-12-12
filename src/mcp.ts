// omenagent.com/mcp: Omen as a remote MCP server (Streamable HTTP, stateless).
//
// Each POST carries one JSON-RPC message (or a batch) and gets its answer back
// in the response: JSON, or, for a tool that takes minutes (ask_omen), an SSE
// stream that keeps the line open with comments and progress notifications
// until the answer comes. No sessions and no server-initiated stream, so GET
// is 405. The tools are the public API's routes; worker.ts supplies them.
//
// The private chat is not here, and cannot be: it is encrypted in the browser
// to Omen's enclave, and a server in between would see every message.

export const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export type McpTool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  /** Takes long enough that the answer is streamed, with keepalives. */
  slow?: boolean;
  run(args: Record<string, unknown>): Promise<Record<string, unknown>>;
};

type Msg = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, any> };

const INSTRUCTIONS =
  'Omen is a trading agent that calls tokens on Robinhood Chain (tokenized stocks and onchain tokens). ' +
  'Every four hours it calls its whole watchlist: BUY, SELL or WAIT, with an entry range, an invalidation level, a conviction out of 5, why, and the risk. ' +
  'Each call is shown against the price now (move, and state: working, against, flat or invalidated). ' +
  'Start with get_markets for the board, get_calls for history. ask_omen makes a fresh call and takes a minute or two; it is rate-limited, so prefer a recent call. ' +
  '$OMEN holders see scan calls 30 minutes before everyone else; without a holder proof those are left out. Not financial advice, and say so when relaying a call.';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, GET, OPTIONS',
  'access-control-allow-headers': 'content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id, x-omen-holder',
  'access-control-expose-headers': 'mcp-session-id',
};

const reply = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
const ok = (id: Msg['id'], result: unknown) => ({ jsonrpc: '2.0', id, result });
const fail = (id: Msg['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** A tool's answer as MCP content: the JSON as text, and structured. */
const asResult = (out: Record<string, unknown>) => ({
  content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
  structuredContent: out,
  isError: typeof out.error === 'string',
});

export async function serveMcp(req: Request, tools: () => Promise<McpTool[]>, waitUntil: (p: Promise<unknown>) => void): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return new Response('Omen MCP: POST JSON-RPC here (Streamable HTTP). See https://docs.omenagent.com/#mcp', { status: 405, headers: { ...CORS, allow: 'POST, OPTIONS' } });

  let body: Msg | Msg[];
  try {
    body = await req.json();
  } catch {
    return reply(fail(null, -32700, 'Parse error'), 400);
  }
  const batch = Array.isArray(body);
  const msgs = (batch ? body : [body]) as Msg[];
  const calls = msgs.filter((m) => m && typeof m.method === 'string' && m.id !== undefined && m.id !== null);
  // Notifications and responses only: accepted, nothing to say back.
  if (!calls.length) return reply(null, 202);

  // One slow tool call, from a client that takes a stream: answer over SSE.
  const only = !batch ? calls[0] : null;
  if (only?.method === 'tools/call' && (req.headers.get('accept') || '').includes('text/event-stream')) {
    const tool = (await tools()).find((t) => t.name === only.params?.name);
    if (tool?.slow) return stream(only, tool, waitUntil);
  }

  const out = [];
  for (const m of calls) out.push(await handle(m, tools));
  return reply(batch ? out : out[0]);
}

async function handle(m: Msg, tools: () => Promise<McpTool[]>) {
  switch (m.method) {
    case 'initialize': {
      const asked = String(m.params?.protocolVersion || '');
      return ok(m.id, {
        protocolVersion: MCP_VERSIONS.includes(asked) ? asked : MCP_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'omen', title: 'Omen', version: '1.0.0', websiteUrl: 'https://omenagent.com' },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok(m.id, {});
    case 'tools/list':
      return ok(m.id, { tools: (await tools()).map(({ run: _r, slow: _s, ...t }) => t) });
    case 'tools/call': {
      const tool = (await tools()).find((t) => t.name === m.params?.name);
      if (!tool) return fail(m.id, -32602, `Unknown tool: ${m.params?.name}`);
      try {
        return ok(m.id, asResult(await tool.run(m.params?.arguments ?? {})));
      } catch (e) {
        console.error('[mcp]', tool.name, e);
        return ok(m.id, asResult({ error: 'failed', message: 'Omen could not answer just now. Try again shortly.' }));
      }
    }
    default:
      return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** A slow tool's answer over SSE: a comment every 10s, progress if the client asked for it, then the result. */
function stream(m: Msg, tool: McpTool, waitUntil: (p: Promise<unknown>) => void): Response {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  const send = (s: string) => w.write(enc.encode(s)).catch(() => {});
  const event = (msg: unknown) => send(`event: message\ndata: ${JSON.stringify(msg)}\n\n`);
  const token = m.params?._meta?.progressToken;
  const start = Date.now();
  let n = 0;
  const beat = setInterval(() => {
    n += 1;
    if (token !== undefined) event({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: n, message: `Omen is reading the market (${Math.round((Date.now() - start) / 1000)}s)` } });
    else send(': keepalive\n\n');
  }, 10_000);
  waitUntil(
    (async () => {
      let res;
      try {
        res = ok(m.id, asResult(await tool.run(m.params?.arguments ?? {})));
      } catch (e) {
        console.error('[mcp]', tool.name, e);
        res = ok(m.id, asResult({ error: 'failed', message: 'Omen could not answer just now. Try again shortly.' }));
      }
      clearInterval(beat);
      await event(res);
      await w.close().catch(() => {});
    })(),
  );
  return new Response(readable, { headers: { ...CORS, 'content-type': 'text/event-stream', 'cache-control': 'no-store' } });
}
