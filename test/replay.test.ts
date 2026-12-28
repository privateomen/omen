import { afterEach, expect, it, vi } from 'vitest';
import worker from '../src/worker';
import { archiveQuotes } from '../src/replay-quotes';
import { decisionCsv, replay, validateBook } from '../public/replay-engine.js';
import { testDb } from './d1';

const at = 1798392240;
const rules = { asset: 'all', side: 'both', limit: 'single', level: 0, size: 100, fee: 0 };
const entry = (id: number, t: number, end: number | null, changes = {}) => ({
  id, at:t, symbol:'NVDA', source:'scan', action:'BUY', price:100, conviction:3,
  closed_at:end, close_price:end ? 105 : null, outcome:end ? 'hit' : null, ...changes,
});
const book = (...calls: ReturnType<typeof entry>[]) => validateBook({ at, symbols:['NVDA','WALLET'], stocks:['NVDA'], calls });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('reads all public v2 calls in order, including corrected results, without the early window or off-list tokens', async () => {
  vi.useFakeTimers({now:at*1000,toFake:['Date']});
  vi.stubGlobal('caches', {default:{ match:async()=>undefined, put:async()=>{} }});
  vi.stubGlobal('fetch', async () => { throw Error('No network'); });
  const db = testDb();
  const ctx = {waitUntil:()=>{}} as unknown as ExecutionContext;
  const get = async (name:string) => {
    const req = new Request('https://omenagent.com/api/'+name, {headers:{'sec-fetch-site':'same-origin'}});
    const res = await worker.fetch(req, {DB:db} as any, ctx);
    expect(res.status).toBe(200);
    return await res.json() as any;
  };
  expect((await get('replay')).calls).toEqual([]);
  const add = (id:number, t:number, s='NVDA', action='BUY', target:number|null=110, source='scan', release:number|null=null) =>
    db.prepare('INSERT INTO calls (id,at,source,symbol,action,price,target,public_at) VALUES (?,?,?,?,?,100,?,?)')
      .bind(id,t,source,s,action,target,release).run();
  await add(1,at-1800);
  await add(2,at-100,'NVDA','BUY',110,'ask',at+50);
  await add(3,at-2000,'HOOD');
  await add(4,at-2000,'TSLA','WAIT');
  await add(5,at-2000,'TSLA','BUY',null);
  await add(6,at-10,'WALLET','SELL',90,'ask');
  await add(1379,at-6000,'AAPL');
  await db.prepare("UPDATE calls SET close_price=102,closed_at=?,outcome='expired' WHERE id=1379").bind(at-2000).run();
  for(let i=10;i<=216;i++)await add(i,at-3000);
  const data = validateBook(await get('replay'));
  expect(data.calls).toHaveLength(209);
  expect(data.calls[0]).toMatchObject({id:1379,corrected:'2026-12-25'});
  expect(data.calls[1].id).toBe(10);
  expect(data.calls.at(-1).id).toBe(6);
  expect(data.stocks).not.toContain('WALLET');
  const baseline = replay(data,{...rules,limit:'repeat'});
  const v2 = (await get('record')).v2;
  expect(baseline).toMatchObject({open:v2.open,closed:v2.closed,pnl:v2.pnl});
});

it('orders ties by ID and frees a token at the exact close, even for opposite signals', () => {
  const v = replay(book(entry(2,1,10),entry(1,1,5),entry(3,5,null),entry(4,6,8,{action:'SELL'})),rules);
  expect(v).toMatchObject({open:1,closed:1,skipped:2,overlap:2,pnl:5});
  expect(v.decisions.map(d=>d.reason)).toEqual(['Target hit','Still holding #1','Open','Still holding #3']);
});

it('charges once per close, inverts sells, and accumulates by close time', () => {
  const v = replay(book(entry(1,1,6),entry(2,2,5,{action:'SELL'}),entry(3,3,null)),{...rules,limit:'repeat',fee:0.2});
  expect(v.curve[0].pnl).toBeCloseTo(-5.2);
  expect(v.pnl).toBeCloseTo(-0.4);
  expect(v.open).toBe(1);
  expect(decisionCsv(v,rules,at).trim().split('\r\n')).toHaveLength(4);
});

it('applies filters before occupying a token and distinguishes unrated calls', () => {
  const data = book(entry(1,1,null,{conviction:null}),entry(2,2,4),entry(3,2,4,{symbol:'WALLET'}));
  expect(replay(data,{...rules,level:1,asset:'stocks',size:500})).toMatchObject({closed:1,open:0,skipped:2,pnl:25});
  expect(replay(data,{...rules,side:'SELL'}).skipped).toBe(3);
  expect(replay(data,{...rules,asset:'WALLET'}).closed).toBe(1);
  expect(replay(data,rules).open).toBe(1);
});

it('rejects duplicate calls and incomplete or invalid prices', () => {
  expect(()=>book(entry(1,1,2),entry(1,1,2))).toThrow();
  expect(()=>book(entry(1,1,2,{price:0}))).toThrow();
  expect(()=>book(entry(1,1,2,{close_price:null}))).toThrow();
});

it('archives only fresh quotes after release, keeps both sizes and never retries a completed sample', async () => {
  vi.useFakeTimers({now:at*1000,toFake:['Date']});
  const db = testDb();
  const add = (id:number, t:number, end:number|null=null, release:number|null=null) =>
    db.prepare("INSERT INTO calls (id,at,source,symbol,action,price,target,horizon_sec,closed_at,public_at) VALUES (?,?,'scan','NVDA','BUY',100,110,86400,?,?)")
      .bind(id,t,end,release).run();
  await add(1,at-2000);
  await add(2,at-1800);
  await add(3,at-2000,at-300);
  await add(4,at-2000,null,at+10);
  await add(5,at-9000);
  const fetchQuote = vi.fn(async (url:string) => {
    const small = new URL(url).searchParams.get('amount') === '100000000';
    return Response.json({amountOut:small?'1000000000000000000':'5000000000000000000',quotedAt:small?at:at-60,validForSeconds:30});
  });
  vi.stubGlobal('fetch',fetchQuote);
  for (let i=0; i<2; i++) await archiveQuotes(db,{NVDA:'token'},at,1800);
  const {results} = await db.prepare('SELECT * FROM replay_quotes ORDER BY call_id,usd').all<any>();
  expect(fetchQuote).toHaveBeenCalledTimes(2);
  expect(results.map(r=>[r.call_id,r.usd,r.status])).toEqual([
    [1,100,'quoted'],[1,500,'stale'],[3,100,'closed_before_access'],[3,500,'closed_before_access'],
  ]);
  expect(JSON.parse(results[0].quote_json).pay).toBe(100);
  expect(results[1].quote_json).toBeNull();
});

it('accepts only the fixed replay counters from the site itself', async () => {
  const db = testDb();
  const ctx = {waitUntil:()=>{}} as unknown as ExecutionContext;
  const post = async (event:string, origin='https://omenagent.com') => worker.fetch(
    new Request('https://omenagent.com/api/replay/event?event='+event, {
      method:'POST',headers:{origin,'sec-fetch-site':'same-origin'},
    }), {DB:db} as any,ctx);
  expect((await post('open')).status).toBe(204);
  expect((await post('arbitrary')).status).toBe(400);
  expect((await post('edit','https://example.com')).status).toBe(403);
  expect(await db.prepare('SELECT channel,n FROM usage').first()).toEqual({channel:'replay_open',n:1});
});
