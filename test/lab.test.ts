import {it,expect} from 'vitest';
import {testDb} from './d1';
import {labApi, tickLab, notifyLab} from '../src/lab';

const t=1798395900;
const symbols=['NVDA','TSLA','WALLET'];
const rules={asset:'stocks',side:'both',limit:'single',level:2,size:100,fee:0.2};
function session(db:D1Database) {
  let cookie='';
  const req=async (now:number,body?:object,v=0,origin='https://omenagent.com')=>{
    const r=await labApi(new Request('https://omenagent.com/api/lab?v='+v,{
      method:body?'POST':'GET',headers:{'content-type':'application/json','sec-fetch-site':'same-origin','x-omen-lab':'1',cookie,origin},
      body:body?JSON.stringify(body):undefined,
    }),db,symbols,now,1800,null);
    expect(r.headers.get('cache-control')).toContain('no-store');
    const set=r.headers.get('set-cookie');
    if(set)cookie=set.split(';')[0];
    return {status:r.status,...await r.json<any>()};
  };
  const start=async (now:number,revision:string|null=null)=>{
    await req(now);
    expect((await req(now,{action:'start',name:'My strategy',rules,revision})).status).toBe(200);
    return (await req(now)).run;
  };
  return {req,start};
}
function add(db:D1Database,id:number,release:number,opts:any={}) {
  return db.prepare(`INSERT INTO calls (id,symbol,at,source,action,price,conviction,target,horizon_sec,public_at,closed_at,close_price,outcome)
    VALUES (?,?,?,?,?,100,?,110,86400,?,?,?,?)`)
    .bind(id,opts.symbol??'NVDA',release-1800,opts.source??'scan',opts.action??'BUY',opts.level??3,opts.release??null,
      opts.end??null,opts.end?110:null,opts.end?'hit':null).run();
}

it('captures only newly public signals, preserves order, prevents repeats and closes from the record', async()=>{
  const db=testDb(), user=session(db);
  await user.start(t);
  await add(db,1,t-1);await add(db,2,t);
  await add(db,3,t+1,{end:t+9});await add(db,4,t+1);
  await add(db,5,t+3,{end:t+2});await add(db,6,t+4,{symbol:'WALLET'});
  await add(db,7,t+5,{level:1});await add(db,8,t+6,{action:'WAIT'});
  await add(db,9,t+9,{action:'SELL'});await add(db,10,t+10);
  await add(db,11,t+1,{source:'ask',release:t+80});
  await tickLab(db,symbols,t+10,1800);
  await tickLab(db,symbols,t+10,1800);
  const {rows}=await user.req(t+10);
  expect(rows.map((r:any)=>r.id)).toEqual([9,8,7,6,5,4,3]);
  expect(rows.map((r:any)=>r.skip)).toEqual([null,'Omen chose WAIT','Below minimum conviction','Outside watchlist','Closed before public access','Still holding #3',null]);
  expect(rows.at(-1).pnl).toBeCloseTo(9.8);
  expect(rows[0].pnl).toBeNull();
  await db.prepare("UPDATE calls SET closed_at=?,close_price=90,outcome='hit' WHERE id=9").bind(t+14).run();
  expect((await user.req(t+20)).rows[0].pnl).toBeCloseTo(9.8);
});

it('respects pause windows between ticks, retains old versions, and isolates and removes journals',async()=>{
  const db=testDb(), a=session(db), b=session(db);
  const run=await a.start(t);
  const change=async (now:number,action:string,revision:string)=>a.req(now,{action,revision});
  expect((await change(t+5,'pause',run.revision)).ok).toBe(true);
  expect((await change(t+6,'resume',run.revision)).status).toBe(409);
  expect((await change(t+9,'resume',(await a.req(t+8)).run.revision)).ok).toBe(true);
  for(const n of [3,6,10,15])await add(db,n,t+n);
  const v2=await a.start(t+12,(await a.req(t+12)).run.revision);
  await tickLab(db,symbols,t+19,1800);
  const old=await a.req(t+20,undefined,1);
  expect(old.run.status).toBe('archived');
  expect(old.rows.map((r:any)=>r.id)).toEqual([10,3]);
  expect((await a.req(t+20)).rows.map((r:any)=>r.id)).toEqual([15]);
  expect((await b.req(t+20)).run).toBeNull();
  await b.start(t+20);
  expect((await b.req(t+21,{action:'delete',revision:v2.revision})).status).toBe(409);
  expect((await change(t+22,'archive',v2.revision)).ok).toBe(true);
  expect((await change(t+23,'delete',(await a.req(t+23)).run.revision)).deleted).toBe(true);
  expect((await a.req(t+24)).run).toBeNull();
  expect((await b.req(t+24)).run.name).toBe('My strategy');
  expect((await db.prepare('SELECT * FROM lab_decisions').all()).results).toHaveLength(0);
});

it('rejects foreign writes, malformed rules, duplicate starts and requests without cookies',async()=>{
  const db=testDb(), u=session(db);
  const start={action:'start',name:'a',rules,revision:null};
  expect((await u.req(t,start)).status).toBe(401);
  await u.req(t);
  expect((await u.req(t,start,0,'https://example.com')).status).toBe(403);
  expect((await u.req(t,{...start,rules:{...rules,fee:-1}})).status).toBe(400);
  await u.start(t);
  expect((await u.req(t,start)).status).toBe(409);
});

it('notifies only on an accepted close and omits the name, symbol and amounts',async()=>{
  const db=testDb(),u=session(db);
  await u.start(t);
  await db.prepare("UPDATE lab_runs SET subscription='{}',notified=?").bind(t).run();
  await add(db,1,t+5,{end:t+10});
  await tickLab(db,symbols,t+20,1800);
  const notes:object[]=[];
  for(let i=0;i<2;i++)await notifyLab(db,t+22,async(_,msg)=>{notes.push(msg);return 'ok'});
  expect(notes).toHaveLength(1);
  expect(JSON.stringify(notes)).not.toMatch(/NVDA|My strategy|100/);
});
