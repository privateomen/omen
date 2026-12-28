import { CORRECTIONS } from './corrections';
import { b64u, publicKey, readSub, sender, type PushKey, type Sub, type Sent } from './push';
import { STOCK } from './v2';

type Rules = { asset: string; side: string; level: number; limit: string; size: number; fee: number };
type Run = {
  id: string; version: number; revision: string; name: string; rules: string; windows: string;
  started: number; changed: number; status: 'running' | 'paused' | 'archived'; alerts: number;
};
type Signal = { id: number; symbol: string; action: string; price: number | null; conviction: number | null;
  released: number; closed_at: number | null; expires: number | null };

function parseRules(r: Rules, symbols: string[]): Rules | null {
  if (!r || !['all','stocks',...symbols].includes(r.asset) || !['both','BUY','SELL'].includes(r.side) ||
      !['single','repeat'].includes(r.limit) || ![0,1,2,3,4,5].includes(r.level) ||
      ![50,100,250,500,1000].includes(r.size) || ![0,0.1,0.2,0.5,1].includes(r.fee)) return null;
  return { asset:r.asset, side:r.side, level:r.level, limit:r.limit, size:r.size, fee:r.fee };
}

// A single statement per public signal applies the same release boundary to every version.
// Writes in the batch see earlier entries, including calls released at the same second.
function decide(db: D1Database, c: Signal, at: number) {
  const unavailable = c.action === 'WAIT' ? 'Omen chose WAIT'
    : c.closed_at != null && c.closed_at <= c.released ? 'Closed before public access'
    : c.expires != null && c.expires <= c.released ? 'Expired before public access'
    : !c.price || c.price <= 0 ? 'No usable call price' : null;
  return db.prepare(
    `INSERT OR IGNORE INTO lab_decisions(run_id,call_id,released,decided,skip)
     SELECT r.id, ?1, ?2, ?3, CASE
       WHEN ?4 IS NOT NULL THEN ?4
       WHEN json_extract(r.rules,'$.asset') NOT IN ('all',?5,?6) THEN 'Outside watchlist'
       WHEN json_extract(r.rules,'$.side') NOT IN ('both',?7) THEN 'Direction excluded'
       WHEN json_extract(r.rules,'$.level') > COALESCE(?8,0) THEN
         CASE WHEN ?8 IS NULL THEN 'Unrated call' ELSE 'Below minimum conviction' END
       WHEN json_extract(r.rules,'$.limit')='single' THEN
         (SELECT 'Still holding #' || d.call_id FROM lab_decisions d JOIN calls p ON p.id=d.call_id
            WHERE d.run_id=r.id AND d.skip IS NULL AND p.symbol=?5
            AND (d.released < ?2 OR (d.released=?2 AND d.call_id < ?1))
            AND (p.closed_at IS NULL OR p.closed_at > ?2) ORDER BY d.released DESC LIMIT 1)
       END
     FROM lab_runs r WHERE r.started < ?2 AND (r.status='running' OR r.changed > ?2)
       AND EXISTS (SELECT 1 FROM json_each(r.windows) w WHERE json_extract(w.value,'$[0]') < ?2
         AND COALESCE(json_extract(w.value,'$[1]'), ?3) > ?2)`
  ).bind(c.id,c.released,at,unavailable,c.symbol,STOCK[c.symbol] ? 'stocks' : 'all',c.action,c.conviction);
}

export async function tickLab(db: D1Database, symbols: string[], at: number, early: number) {
  const state = await db.prepare("SELECT value FROM state WHERE key='lab_checked'").first<{value:string}>();
  const first = state ? Number(state.value) : (await db.prepare('SELECT MIN(started) AS t FROM lab_runs').first<{t:number|null}>())?.t ?? at;
  // Re-read the last two ticks for delayed writes. The primary key makes retries idempotent.
  const since = first - 600;
  const {results} = await db.prepare(
    `WITH recent AS (
       SELECT id, symbol, action, price, conviction, closed_at, at + horizon_sec AS expires,
         COALESCE(public_at, CASE WHEN source='scan' THEN at + ? ELSE at END) AS released
       FROM calls WHERE at >= ? AND (action='WAIT' OR target IS NOT NULL)
     ) SELECT * FROM recent WHERE released >= ? AND released < ? ORDER BY released,id LIMIT 100`
  ).bind(early,since-early,since,at).all<Signal>();
  const statements = results.filter(c=>symbols.includes(c.symbol)).map(c=>decide(db,c,at));
  const checked = results.length === 100 ? results[99].released : at;
  statements.push(db.prepare(`INSERT INTO state(key,value) VALUES ('lab_checked',?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE CAST(value AS INTEGER) < ?`).bind(String(checked),checked));
  await db.batch(statements);
}

export async function notifyLab(db: D1Database, at: number, send: (s: Sub, msg: object, ttl:number)=>Promise<Sent>) {
  const {results} = await db.prepare(
    `SELECT r.id,r.subscription,r.notified,MAX(c.closed_at) AS latest FROM lab_runs r
     JOIN lab_decisions d ON d.run_id=r.id JOIN calls c ON c.id=d.call_id
     WHERE r.subscription IS NOT NULL AND r.status!='archived' AND d.skip IS NULL
       AND c.closed_at > r.notified AND c.closed_at > ? AND c.closed_at <= ?
     GROUP BY r.id LIMIT 30`
  ).bind(at-3600,at).all<{id:string; subscription:string; notified:number; latest:number}>();
  await Promise.all(results.map(async r=>{
    const claim = await db.prepare('UPDATE lab_runs SET notified=? WHERE id=? AND notified=? AND subscription=?')
      .bind(r.latest,r.id,r.notified,r.subscription).run();
    if (!claim.meta.changes) return;
    const status = await send(JSON.parse(r.subscription), {
      title:'Omen Lab',body:'A paper position closed. Open your journal to see the result.',url:'/lab',tag:'omen-lab',
    }, 3600).catch(()=>'failed');
    if (status !== 'ok') await db.prepare('UPDATE lab_runs SET notified=?,subscription=? WHERE id=? AND notified=? AND subscription=?')
      .bind(r.notified,status==='gone'?null:r.subscription,r.id,r.latest,r.subscription).run();
  }));
}

export async function labSchedule(db: D1Database, symbols: string[], at: number, early: number, key: PushKey | null) {
  if (at % 86400 < 600) {
    await db.prepare('DELETE FROM lab_runs WHERE owner IN (SELECT owner FROM lab_runs GROUP BY owner HAVING MAX(MAX(visited,changed)) < ? LIMIT 25)')
      .bind(at-365*86400).run();
  }
  await tickLab(db,symbols,at,early);
  if (key) await notifyLab(db,at,sender(key));
}

const projections = 'id,version,revision,name,rules,windows,started,changed,status,subscription IS NOT NULL AS alerts,visited';
const latest = (db:D1Database, owner:string) => db.prepare(
  `SELECT ${projections} FROM lab_runs WHERE owner=? ORDER BY version DESC LIMIT 1`
).bind(owner).first<Run>();

async function view(db:D1Database, owner:string, version:number, at:number, early:number) {
  const {results:runs} = await db.prepare(`SELECT ${projections} FROM lab_runs WHERE owner=? ORDER BY version DESC`)
    .bind(owner).all<Run & {visited:number}>();
  const run = runs.find(r=>r.version===version) ?? runs[0];
  if (!run) return {versions:[],run:null,rows:[],at};
  if (runs[0].visited < at-3600) await db.prepare('UPDATE lab_runs SET visited=? WHERE id=?').bind(at,runs[0].id).run();
  const rules:Rules = JSON.parse(run.rules);
  const [journal,checked,scans] = await Promise.all([
    db.prepare(
      `SELECT d.call_id AS id,d.released,d.decided,d.skip,c.at,c.symbol,c.action,c.conviction,c.price,c.target,c.invalidation,
       c.source,c.closed_at,c.close_price,c.outcome,q.status AS quote_status,q.observed_at,q.quote_json
       FROM lab_decisions d JOIN calls c ON c.id=d.call_id
       LEFT JOIN replay_quotes q ON q.call_id=d.call_id AND q.usd=?
       WHERE d.run_id=? AND d.released < ? ORDER BY d.released DESC,d.call_id DESC`
    ).bind(rules.size,run.id,at).all<Signal & {skip:string|null; close_price:number|null;quote_json:string|null}>(),
    db.prepare("SELECT value FROM state WHERE key='lab_checked'").first<{value:string}>(),
    db.prepare('SELECT at,ok FROM scan_runs WHERE at>=? AND at<? ORDER BY at').bind(run.started-early,at-early)
      .all<{at:number;ok:number}>(),
  ]);
  const rows = journal.results.map(({quote_json,...c})=>{
    const quote = quote_json ? JSON.parse(quote_json) : null;
    const closed = !c.skip && c.closed_at != null && c.close_price != null && c.price != null && c.price > 0;
    const result = (exit:number)=>rules.size*((exit-c.price!)/c.price!*(c.action==='BUY'?1:-1)-rules.fee/100);
    const correction = CORRECTIONS[c.id];
    return {...c, pnl:closed ? result(c.close_price!) : null, correction:correction ? {
      on:correction.on, before:correction.was.outcome, pnl:closed ? result(correction.was.close_price) : null,
    } : null, quote:quote ? {pay:quote.pay,get:quote.get,at:quote.quoted_at,fee_bps:quote.fee_bps} : null};
  });
  const windows:[number,number|null][] = JSON.parse(run.windows);
  const missed:number[] = [];
  for (let slot=Math.floor((run.started-early-1800)/14400)*14400+1800; slot+1800+early<at; slot+=14400) {
    if (windows.some(([start,end])=>start<slot+early && (!end || end>slot+early)) &&
        !scans.results.some(s=>s.ok && s.at>=slot && s.at<slot+14400)) missed.push(slot);
  }
  return {
    at, checked:Number(checked?.value||0), missed,
    versions:runs.map(({version,name,status})=>({version,name,status})),
    run:{...run,rules,windows}, rows,
  };
}

const cookieName = '__Host-omen-lab';
export async function labApi(req:Request, db:D1Database, symbols:string[], at:number, early:number, key:PushKey|null) {
  const url = new URL(req.url);
  const headers = new Headers({'cache-control':'private, no-store','vary':'Cookie','x-content-type-options':'nosniff'});
  const reply = (body:unknown,status=200)=>Response.json(body,{status,headers});
  const fail = (message:string,status=400)=>reply({message},status);
  if (req.headers.get('sec-fetch-site') !== 'same-origin' || req.headers.get('x-omen-lab') !== '1')
    return fail('Open Lab on the Omen website.',403);
  const token = req.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  const known = token && /^[a-zA-Z0-9_-]{43}$/.test(token);
  const secret = known ? token : b64u(crypto.getRandomValues(new Uint8Array(32)));
  const owner = b64u(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))));
  const open = () => headers.set('set-cookie',`${cookieName}=${secret}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`);
  if (req.method === 'GET') {
    open();
    return reply({...await view(db,owner,Number(url.searchParams.get('v')),at,early),pushKey:key?publicKey(key):null});
  }
  if (req.method !== 'POST' || req.headers.get('origin')!==url.origin) return fail('Open Lab on the Omen website.',403);
  if (!known) return fail('Allow first-party cookies and reload Lab to save a run.',401);
  if (!req.headers.get('content-type')?.startsWith('application/json') || Number(req.headers.get('content-length'))>4096)
    return fail('Send a short JSON request.');
  const body = await req.json<any>().catch(()=>null);
  if (!body || typeof body.action!=='string') return fail('Choose an action.');
  const current = await latest(db,owner);
  const conflict = () => fail('This strategy changed in another tab. Reload Lab to see the latest version.',409);
  if (body.revision !== (current?.revision ?? null)) return conflict();
  const rev = crypto.randomUUID();
  const {action} = body;
  if (action === 'start') {
    const rules = parseRules(body.rules,symbols);
    const name = typeof body.name==='string' ? body.name.trim() : '';
    if (!rules || !name || name.length>44 || /[\u0000-\u001f]/.test(name)) return fail('Check the strategy name and rules.');
    const version = (current?.version ?? 0)+1;
    const writes = [];
    if (current) writes.push(db.prepare(
      `UPDATE lab_runs SET status='archived',changed=CASE WHEN status='archived' THEN changed ELSE ? END,
       subscription=NULL,revision=?, windows=CASE WHEN status='running' THEN json_set(windows,'$[#-1][1]',?) ELSE windows END
       WHERE owner=? AND revision=? AND id=?`).bind(at,rev,at,owner,current.revision,current.id));
    const id = crypto.randomUUID();
    writes.push(db.prepare(
      `INSERT OR IGNORE INTO lab_runs(id,owner,version,revision,name,rules,started,changed,status,windows)
       SELECT ?,?,?,?,?,?,?,?,'running',? WHERE ?=1 OR EXISTS(SELECT 1 FROM lab_runs WHERE owner=? AND revision=?)`
    ).bind(id,owner,version,crypto.randomUUID(),name,JSON.stringify(rules),at,at,JSON.stringify([[at,null]]),version,owner,rev));
    const saved = await db.batch(writes);
    if (!saved.at(-1)?.meta.changes) return conflict();
  } else {
    if (!current) return conflict();
    if (action==='delete') {
      const removed = await db.prepare(`DELETE FROM lab_runs WHERE owner=? AND EXISTS
        (SELECT 1 FROM lab_runs WHERE owner=? AND revision=?)`).bind(owner,owner,current.revision).run();
      if (!removed.meta.changes) return conflict();
      headers.set('set-cookie',`${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`);
      return reply({deleted:true});
    }
    if (current.status==='archived') return conflict();
    let write;
    if (action==='alerts') {
      const sub = readSub(body.subscription);
      if (body.subscription!==null && (!key || !sub)) return fail('This browser could not enable close alerts.');
      write = db.prepare('UPDATE lab_runs SET revision=?, subscription=?, notified=? WHERE id=? AND owner=? AND revision=?')
        .bind(rev,sub?JSON.stringify(sub):null,at,current.id,owner,current.revision);
    } else {
      const status = action==='pause' && current.status==='running' ? 'paused'
        : action==='resume' && current.status==='paused' ? 'running' : action==='archive' ? 'archived' : null;
      if (!status) return fail('This action is unavailable.');
      const windows = JSON.parse(current.windows);
      if (status==='running') windows.push([at,null]);
      else if (current.status==='running') windows.at(-1)[1]=at;
      write = db.prepare(`UPDATE lab_runs SET status=?,changed=?,windows=?,revision=?,
          subscription=CASE WHEN ?='archived' THEN NULL ELSE subscription END WHERE id=? AND owner=? AND revision=?`)
        .bind(status,at,JSON.stringify(windows),rev,status,current.id,owner,current.revision);
    }
    if (!(await write.run()).meta.changes) return conflict();
  }
  open();
  return reply({ok:true});
}
