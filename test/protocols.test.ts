import { describe, expect, it } from 'vitest';
import { pickSkill, summary } from '../src/a2a';
import { serveMcp, type McpTool } from '../src/mcp';

describe('A2A: which skill a message asks for', () => {
  const pick = (text: string) => pickSkill([{ text }], ['NVDA', 'TSLA']);
  it.each([
    ['What do you think of $NVDA right now?', 'ask_omen', { symbol: 'NVDA' }],
    ['Last calls on TSLA', 'get_calls', { symbol: 'TSLA', limit: 3 }],
    ['How good is your track record?', 'get_record', {}],
    ['Which tokens do you cover?', 'get_watchlist', {}],
    ['hello', 'get_markets', {}],
  ])('%s', (text, skill, args) => expect(pick(text)).toEqual({ skill, args }));
  it('takes a data part that names a skill, and not one that does not exist', () => {
    expect(pickSkill([{ data: { skill: 'get_vote', x: 1 } }], [])).toEqual({ skill: 'get_vote', args: { x: 1 } });
    expect(pickSkill([{ data: { skill: 'drop_tables' } }], []).skill).toBe('get_markets');
  });
  it('says an error in words', () => expect(summary('ask_omen', { error: 'slow_down', message: 'Later.' })).toBe('Later.'));
});

describe('MCP', () => {
  const tool = { name: 'echo', description: '', inputSchema: { type: 'object' }, run: async (a: any) => { if (a.fail) throw new Error('secret detail'); return a; } } as unknown as McpTool;
  const rpc = async (body: unknown) => {
    const res = await serveMcp(new Request('https://omenagent.com/mcp', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), async () => [tool], () => {});
    return { status: res.status, body: JSON.parse((await res.text()) || 'null') };
  };
  it('lists its tools without their code', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(body.result.tools[0].name).toBe('echo');
    expect(body.result.tools[0].run).toBeUndefined();
  });
  it('never passes an internal error on', async () => {
    const { body } = await rpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { fail: true } } });
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
  it('refuses what it cannot read or does not know', async () => {
    expect((await rpc('{')).body.error.code).toBe(-32700);
    expect((await rpc({ jsonrpc: '2.0', id: 1, method: 'nope' })).body.error.code).toBe(-32601);
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  });
});
