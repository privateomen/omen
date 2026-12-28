import { validateBook, replay } from './replay-engine.js';

const el = id => document.getElementById(id);
const controls = el('controls');
const draftKey = 'omen.lab.draft';
const defaults = { asset:'all', side:'both', limit:'single', level:0, size:100, fee:0 };
let data, book, draft, events = [], page = '', busy = false, limit = 12, lastVisit = 0;
const signed = n => {
  const cents = Math.round(n * 100);
  return (cents < 0 ? '−' : cents > 0 ? '+' : '') + '$' + (Math.abs(cents)/100).toFixed(2);
};
const fmt = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'});
const when = t => fmt.format(t*1000)+' UTC';
const node = (tag, text) => {
  const n = document.createElement(tag);
  if (text != null) n.textContent=text;
  return n;
};
function show(id, heading, lead, mode, stamp, top=true) {
  page=id;
  for (const view of ['editor','review','journal','strategy']) el(view).hidden=view!==id;
  document.querySelector('.lab h1').textContent=heading;
  el('lead').textContent=lead;
  el('mode').textContent=mode;
  el('stamp').textContent=stamp;
  document.title=heading+' · Omen Lab';
  if(top) {
    if(document.activeElement!==document.body)document.querySelector('.lab h1').focus({preventScroll:true});
    window.scrollTo({top:0,behavior:'instant'});
  }
}
function say(message,reload=false) {
  el('notice').textContent=message;
  el('retry').hidden=!reload;
  if(message)el('notice').scrollIntoView({block:'center'});
}
async function request(body,version=0) {
  const res = await fetch('/api/lab'+(version?'?v='+version:''), {
    method:body?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(15000),
    headers:{'x-omen-lab':'1', 'content-type':'application/json'},
    body:body?JSON.stringify(body):undefined,
  });
  const d=await res.json();
  if(!res.ok)throw Error(d.message || 'Could not reach Lab. Reload to check your run.');
  return d;
}
async function perform(fn) {
  if(busy)return;
  busy=true;
  say('');
  const actions=[...document.querySelectorAll('.lab button,.lab select,.lab input')];
  for(const button of actions)button.disabled=true;
  try { await fn(); }
  catch(e) {say(e.message||'Could not reach Lab. Reload to try again.',true);}
  finally {busy=false;for(const button of actions)button.disabled=false;}
}
function describe(r) {
  const side = r.side==='both'?'BUY and SELL':r.side;
  const assets = r.asset==='all'?'all tokens':r.asset==='stocks'?'stock tokens':r.asset;
  return `Score ${side} calls on ${assets} at $${r.size} each. ${r.level?'Require conviction of at least '+r.level+'/5. ':''}${r.limit==='single'?'Skip new calls while the same token is open.':'Allow overlapping positions.'} ${r.fee?'Deduct '+r.fee+'% per round trip.':'Assume zero fees.'}`;
}
function sync() {
  const name=controls.elements.namedItem('name');
  const rules={};
  for(const [key,v] of Object.entries(defaults)){
    const value=controls.elements.namedItem(key).value;
    rules[key]=typeof v==='number'?Number(value):value;
  }
  draft={name:name.value.trim(),rules};
  name.setCustomValidity(draft.name?'':'Enter a name.');
  el('sentence').textContent=describe(rules);
  previewRules(el('preview'),rules);
}
function previewRules(preview,rules) {
  if(!book?.calls.length) {
    preview.textContent='Historical results unavailable. You can still run new calls.';
    return;
  }
  const r=replay(book,rules);
  preview.replaceChildren(node('h3',r.closed?`${r.closed} closed · ${signed(r.pnl)}`:'No closed calls'),node('small',`${r.open} open · ${r.skipped} skipped`),
    node('p','Past calls at their recorded prices. Your new run starts empty.'));
  preview.lastChild.className='light';
}
function edit(item) {
  const rules=item?.rules || defaults;
  el('cancel').hidden=!data.run;
  controls.elements.namedItem('name').value=item?.name || (rules.limit==='single'?'One at a time':'Every eligible call');
  for(const k of Object.keys(defaults))controls.elements.namedItem(k).value=rules[k];
  sync();
  show('editor','Lab','Turn your rules into a paper strategy.','Paper only · Beta','One active run per browser');
  if (!controls.elements.asset.value) {
    controls.elements.asset.value='all';sync();
    say('The previous token is no longer on the watchlist. Choose a new watchlist.');
  }
}
let proposed, pending, recent=[];
const question=el('question');
const conversation=el('conversation');
const labels={asset:'Watchlist',side:'Direction',limit:'Positions',level:'Min. conviction',size:'Per call',fee:'Round trip'};
const symbols=()=>Array.from(controls.elements.asset.options).slice(2).map(o=>o.value);
function formatRule(field,value){
  if(field==='fee')return value+'%';
  if(field==='size')return '$'+value;
  return Array.from(controls.elements[field].options).find(o=>o.value===String(value))?.textContent;
}
function present() {
  const list=el('proposed');
  list.replaceChildren();
  let changed=false;
  for(const [field,label] of Object.entries(labels)){
    const row=node('div');
    const value=node('dd');
    if(draft.rules[field]!==proposed[field]){
      changed=true;
      value.append(node('del',formatRule(field,draft.rules[field])),' → ');
      value.className='change';
    }
    value.append(formatRule(field,proposed[field]));
    row.append(node('dt',label),value);
    list.append(row);
  }
  el('proposal-title').textContent=changed?'Proposed rules':'Starting rules';
  el('use-proposal').hidden=!changed;
  previewRules(el('projection'),proposed);
  if(changed && book?.calls.length) {
    const before=replay(book,draft.rules);
    const comparison=node('small',before.closed?`Starting rules · ${before.closed} closed · ${signed(before.pnl)}`:'Starting rules · No closed calls');
    el('projection').children[1].after(comparison);
  }
}
function sending(value) {
  question.readOnly=value;
  for(const id of ['send','apply','try-replay'])el(id).disabled=value;
  el('discard').disabled=el('clear-chat').disabled=false;
  el('clear-chat').textContent=value?'Cancel & clear':'Clear chat';
}
function forget() {
  pending?.abort();
  pending=null;
  recent=[];
  question.value='';
  conversation.replaceChildren();
  el('suggestions').hidden=false;
  el('chat-status').textContent='';
  proposed=null;
  el('proposed').replaceChildren();
  el('projection').replaceChildren();
  sending(false);
}
function build() {
  forget();
  proposed={...draft.rules};
  present();
  show('strategy','AI Strategy Builder','Describe the calls you’d take. Check the rules before using them.','OffRouter · Paper only','Free allowance, then 0.03 USDG per message');
}
function finishBuilder(item) {
  forget();
  edit(item);
}
function proposedDraft(){
  const generic=['One at a time','Every eligible call',''].includes(draft.name);
  const name=generic?[(proposed.asset==='all'?'All tokens':proposed.asset==='stocks'?'Stocks':proposed.asset),
    proposed.side==='both'?'BUY & SELL':proposed.side,proposed.level?'≥ '+proposed.level+'/5':''].filter(Boolean).join(' · '):draft.name;
  return {name:name.slice(0,44),rules:{...proposed}};
}
function appendTurn(who,message,receipt,changes,payment) {
  const entry=node('div');
  entry.append(node('small',who),node('p',message));
  if(changes)entry.append(node('small',changes));
  if(receipt){
    const link=node('a','Model receipt ↗');
    Object.assign(link,{href:receipt,target:'_blank',rel:'noopener noreferrer'});
    entry.append(link);
  }
  if(payment){
    if(payment.url){
      const link=node('a',payment.label+' ↗');
      Object.assign(link,{href:payment.url,target:'_blank',rel:'noopener noreferrer'});
      entry.append(link);
    } else entry.append(node('small',payment.label));
  }
  conversation.append(entry);
  conversation.scrollTop+=entry.getBoundingClientRect().top-conversation.getBoundingClientRect().top;
  return entry;
}
async function send() {
  const text=question.value.trim();
  if(!text || pending || page!=='strategy')return;
  const request=new AbortController();
  let waiting;
  pending=request;
  const status=el('chat-status');
  sending(true);
  status.textContent='Waiting for Omen…';
  try {
    const {translate,checkout}=await import('./builder.js');
    if(request.signal.aborted)return;
    const out=await translate(symbols(),proposed,recent,text,request.signal,async(offer,signal)=>{
      el('stamp').textContent='0 free messages left · 0.03 USDG per message';
      status.textContent='Review payment for one reply.';
      const payment=await checkout(offer,signal);
      if(payment && !signal.aborted){
        el('discard').disabled=el('clear-chat').disabled=true;
        el('clear-chat').textContent='Payment pending';
        const start=Date.now();
        const update=()=>{
          const elapsed=Math.floor((Date.now()-start)/1000);
          status.textContent='Signed · Waiting for Omen ('+elapsed+'s). Keep this tab open. No need to sign again.';
        };
        update();
        waiting=setInterval(update,1000);
      }
      return payment;
    });
    if(request.signal.aborted)return;
    const changes=Object.keys(labels).filter(k=>proposed[k]!==out.rules[k])
      .map(k=>labels[k]+' → '+formatRule(k,out.rules[k])).join(' · ');
    proposed=out.rules;
    if(out.answer)recent=[...recent.slice(-2),{question:text,answer:out.answer}];
    el('suggestions').hidden=true;
    appendTurn('You',text);
    const response=appendTurn(out.reply?'Omen':'Builder',out.reply||out.warning,out.receipt,changes,out.payment);
    question.value='';
    present();
    status.textContent=!changes?'No rules changed.':el('use-proposal').hidden?'Back to your starting rules.':'Check the proposed rules before using them.';
    if(out.warning)status.textContent=out.warning;
    else if(out.remaining===0)status.textContent+=' Each new message needs a separate signature.';
    if(out.remaining!==null)el('stamp').textContent=out.remaining===0?'0 free messages left · 0.03 USDG per message':out.remaining+' free message'+(out.remaining===1?'':'s')+' left';
    if(matchMedia('(max-width:760px)').matches){
      question.blur();
      conversation.scrollIntoView({block:'start',behavior:'instant'});
    } else if(response.getBoundingClientRect().top<80 || response.getBoundingClientRect().top>innerHeight-120) {
      conversation.scrollIntoView({block:'start',behavior:'instant'});
    }
  } catch(e) {
    if(!request.signal.aborted){
      status.textContent=e.message;
      status.scrollIntoView({block:'nearest'});
    }
  } finally {
    clearInterval(waiting);
    if(request===pending){
      pending=null;
      sending(false);
    }
  }
}
el('compose').onsubmit=e=>{e.preventDefault();send()};
question.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send()}
};
for(const button of el('suggestions').querySelectorAll('button')){
  button.onclick=()=>{if(!pending){question.value=button.textContent;question.focus()}};
}
el('clear-chat').onclick=()=>{build();question.focus()};
el('discard').onclick=()=>finishBuilder(draft);
el('apply').onclick=()=>finishBuilder(proposedDraft());
el('try-replay').onclick=()=>transfer(proposedDraft());
el('build').onclick=()=>{sync();build()};
window.addEventListener('pagehide',forget);

function review() {
  const replacing=data.versions[0] && data.versions[0].status!=='archived';
  el('replacement').textContent=replacing?'Starting this version archives your current run. It keeps its journal and follows open positions to their close. Close alerts for that version stop.':'';
  el('start').textContent=replacing?'Archive & start new run →':'Start paper run →';
  el('title').textContent=draft.name;
  el('description').textContent=describe(draft.rules);
  show('review','Review','Check the rules before starting.','Paper only','No orders or wallet permissions');
}
function transfer(item) {
  try {
    sessionStorage.setItem(draftKey,JSON.stringify({name:item.name,rules:item.rules}));
    location.assign('/replay#from-lab');
  } catch { say('Allow browser storage to transfer your rules.'); }
}
function eventRows(rows) {
  const all=[];
  for(const c of rows) {
    const kind=c.action==='WAIT'?'wait':c.skip?'skip':'opened';
    all.push({kind,c,t:c.released});
    if(c.pnl!=null)all.push({kind:'closed',c,t:c.closed_at});
  }
  for(const t of data.missed)all.push({kind:'missed',t});
  return all.sort((a,b)=>b.t-a.t || (b.c?.id??0)-(a.c?.id??0));
}
function article({kind,c,t}) {
  const row=node('article'), meta=node('div'), body=node('div');
  row.append(meta,body);
  meta.append(node('small',when(t)));
  if(!c) {
    body.append(node('h3','Missed scan'),node('p','No usable scan arrived for this slot.'));
    return row;
  }
  const link=node('a','#'+c.id+' ↗');
  link.className='mono';link.href='/c/'+c.id;link.target='_blank';link.rel='noopener';meta.append(link);
  const label={closed:'Closed',opened:'Opened',skip:'Skipped',wait:'Wait'}[kind];
  body.append(node('h3',label+' · '+c.symbol));
  const line=kind==='closed'?`${c.outcome} at $${c.close_price} · ${signed(c.pnl)} after costs`
    : c.skip || `$${data.run.rules.size} at the call price of $${c.price}`;
  body.append(node('p',c.action+' · '+line));
  body.append(node('small',`${c.source==='scan'?'Scan':'Quick ask'} · ${c.conviction?c.conviction+'/5':'Unrated'} · ${kind==='closed'?'Recorded close':'Public release'}`));
  if(kind==='closed' && c.correction)body.append(node('small',`Corrected ${c.correction.on}. Previously ${c.correction.before}, ${signed(c.correction.pnl)}.`));
  if(kind==='opened' && c.quote) {
    const q=c.quote;
    body.append(node('small',`Stoa sample · ${when(q.at)} · ${q.pay} ${c.action==='BUY'?'USDG':c.symbol} for ${q.get} ${c.action==='BUY'?c.symbol:'USDG'}. For comparison only.`));
  } else if(kind==='opened' && c.quote_status)body.append(node('small','No usable public quote at sampling time.'));
  return row;
}
function log() {
  const filter=el('filter').value;
  const list=events.filter(e=>filter==='all'||(filter==='today'?e.t>=Math.floor(data.at/86400)*86400:e.kind===filter));
  const empty=events.length?'No matching events. Choose All events to see the full journal.':'Your first decision will appear here after a new public call.';
  el('events').replaceChildren(...(list.length?list.slice(0,limit).map(article):[node('p',empty)]));
  el('older').hidden=list.length<=limit;
}
function journal(top=true) {
  const {run,rows,versions,at,checked}=data;
  if(!run)return edit();
  const current=run.version===versions[0].version, archived=run.status==='archived', paused=run.status==='paused';
  const closed=rows.filter(c=>c.pnl!=null), open=rows.filter(c=>!c.skip&&c.pnl==null);
  const title=archived?'Archived':paused?'Paused':rows.length?'Running':'Waiting for first call';
  el('journal-name').textContent=run.name;
  el('versions').replaceChildren(...versions.map(v=>new Option('v'+v.version+' · '+v.status,v.version,false,v.version===run.version)));
  el('toggle').hidden=archived;
  el('archive').hidden=archived;
  el('remove').hidden=!current;
  el('toggle').textContent=paused?'Resume':'Pause';
  el('alerts').hidden=archived || !data.pushKey || (!run.alerts && !('PushManager' in window && 'serviceWorker' in navigator && 'Notification' in window));
  el('notify').textContent=run.alerts?'Disable alerts':'Enable alerts';
  el('since').textContent='Started '+when(run.started)+' · Paper scoring v1';
  el('windows').textContent=run.windows.map(([s,e])=>when(s)+' to '+(e?when(e):'now')).join(' · ');
  el('run-rules').textContent=describe(run.rules);
  const total=closed.reduce((sum,c)=>sum+c.pnl,0);
  const metrics=[['Closed P&L',closed.length?signed(total):'Pending'],['Open',open.length],['Closed',closed.length],['Skipped',rows.filter(c=>c.skip&&c.action!=='WAIT').length]];
  el('metrics').replaceChildren(...metrics.map(([label,n])=>{const box=node('div');box.append(node('span',label),node('strong',n));box.firstChild.className='mono';return box}));
  const fees=closed.length*run.rules.size*run.rules.fee/100;
  el('cost').textContent=`$${fees.toFixed(2)} assumed fees · ${rows.filter(c=>c.action==='WAIT').length} waits · ${data.missed.length} missed scans`;
  const next=(Math.floor((at-1800)/14400)+1)*14400+1800;
  let status=archived||paused?`${title} ${when(run.changed)}. Existing positions still follow Omen’s closes.`
    : 'Next scheduled scan '+when(next)+'. Scan calls become public after 30 minutes. Lab checks every five minutes.';
  if(!archived && (!checked || at-checked>720))status+=' Waiting for a fresh scheduler check.';
  el('status-line').textContent=status;
  events=eventRows(rows);
  const visited='omen.lab.seen.'+run.id;
  try {
    if(top)lastVisit=Number(localStorage.getItem(visited))||0;
    localStorage.setItem(visited,String(at));
  }catch {lastVisit=0}
  const fresh=events.filter(e=>Math.max(e.c?.decided||0,e.t)>lastVisit).length;
  const today=events.filter(e=>e.t>=Math.floor(at/86400)*86400);
  el('digest').textContent=`Today UTC · ${today.filter(e=>e.kind==='opened').length} opened · ${today.filter(e=>e.kind==='closed').length} closed`+(lastVisit?' · '+fresh+' new events since your visit':'');
  if(top){limit=12;el('filter').value='all'}
  log();
  show('journal','Journal','Paper decisions on new public calls.',title,checked?'Scheduler checked '+when(checked):'First check pending',top);
}
async function mutate(action,extra={}) {
  const revision=data.run?.revision ?? null;
  await request({action,revision,...extra});
  if(action==='start'||action==='delete') {
    try { sessionStorage.removeItem(draftKey); } catch {}
    if(action==='delete') {
      try {
        for(const k of Object.keys(localStorage))if(k.startsWith('omen.lab.seen.'))localStorage.removeItem(k);
      } catch {}
    }
    window.history.replaceState(null,'','/lab');
  }
  data=await request();
  journal();
}
function confirmAction(action) {
  const deleting=action==='delete';
  const dialog=el('confirm');
  el('confirm-title').textContent=deleting?'Delete all Lab data?':'Archive this run?';
  el('warning').textContent=deleting?'All versions, decisions and Lab alerts for this browser will be removed. You cannot undo this.':'New entries and alerts stop. You can still read this journal and see how open positions close.';
  el('accept').textContent=deleting?'Delete all':'Archive';
  dialog.returnValue='';
  dialog.onclose=()=>{if(dialog.returnValue==='yes')perform(()=>mutate(action))};
  dialog.showModal();
}
async function alerts() {
  if(data.run.alerts)return mutate('alerts',{subscription:null});
  const granted=await Notification.requestPermission();
  if(granted!=='granted')throw Error('Allow notifications in your browser to turn on close alerts.');
  const reg=await navigator.serviceWorker.register('/alerts-sw.js');
  await navigator.serviceWorker.ready;
  const key=Uint8Array.from(atob(data.pushKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const sub=await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  await mutate('alerts',{subscription:sub.toJSON()});
}
async function boot() {
  const [state,history]=await Promise.all([request(),fetch('/api/replay',{cache:'no-cache',signal:AbortSignal.timeout(12000)}).then(r=>r.json()).then(validateBook).catch(()=>null)]);
  data=state;book=history;
  const symbols=book?.symbols || (await (await fetch('/api/watchlist')).json()).watchlist.map(w=>w.symbol);
  const select=controls.elements.asset;
  select.length=2;
  for(const s of symbols.slice().sort())select.add(new Option(s,s));
  let incoming;
  const hash=location.hash;
  if(hash==='#draft'||hash==='#refine'||hash==='#builder') {
    if(hash!=='#builder')try { incoming=JSON.parse(sessionStorage.getItem(draftKey)); } catch {}
    window.history.replaceState(null,'','/lab');
  }
  if(hash==='#builder'||hash==='#refine'){
    edit(incoming||data.run);
    build();
    if(hash==='#refine'&&!incoming?.rules)say('Could not load the Replay draft. Check the starting rules.');
  }
  else if(incoming?.rules || !data.run)edit(incoming);
  else journal();
}
async function refresh(top=false) {
  const version=Number(el('versions').value);
  const state=await request(undefined,version);
  if(page!=='journal')return;
  data=state;journal(top);
}
controls.oninput=sync;
controls.onchange=sync;
controls.onsubmit=e=>{e.preventDefault();sync();review()};
el('test').onclick=()=>{sync();transfer(draft)};
el('cancel').onclick=()=>journal();
el('edit').onclick=()=>edit(draft);
el('start').onclick=()=>perform(()=>mutate('start',draft));
el('copy').onclick=()=>copyRun(false);
el('revise').onclick=()=>copyRun(true);
function copyRun(withChat) {
  return perform(async()=>{
    const copy=data.run;
    data=await request();
    edit({name:copy.name,rules:copy.rules});
    if(withChat)build();
  });
}
el('retest').onclick=()=>transfer(data.run);
el('toggle').onclick=()=>perform(()=>mutate(data.run.status==='paused'?'resume':'pause'));
el('refresh').onclick=()=>perform(()=>refresh(false));
el('archive').onclick=()=>confirmAction('archive');
el('remove').onclick=()=>confirmAction('delete');
el('versions').onchange=()=>perform(()=>refresh(true));
el('older').onclick=()=>{limit+=12;log()};
el('filter').onchange=()=>{limit=12;log()};
el('notify').onclick=()=>perform(alerts);
el('retry').onclick=()=>location.reload();
setInterval(()=>{if(!busy && !document.hidden && page==='journal' && !el('confirm').open)perform(()=>refresh(false))},60000);
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
document.querySelector('.lab h1').tabIndex=-1;
perform(boot);
