import { cloudEnabled, supabase, store } from './cloud.js';
import { createSyncEngine } from './syncEngine.js';
import { initSplit, startSplit, stopSplit, refreshSplit, splitPending, renderSplit, splitTitle, inGroup, splitAct, splitChange, openDrawer, SPLIT_TABS, IC, V as SV } from './split.js';

/* ---------- constants ---------- */
let KEY='expenses.app.v1';
const DEFAULT_CATS=[['Groceries','🛒','#22c55e'],['Dining Out','🍽️','#f97316'],['Transport','🚕','#3b82f6'],['Fuel','⛽','#64748b'],['Housing','🏠','#8b5cf6'],['Utilities','💡','#eab308'],['Mobile & Internet','📶','#06b6d4'],['Health','💊','#ef4444'],['Shopping','🛍️','#ec4899'],['Entertainment','🎬','#a855f7'],['Travel','✈️','#0ea5e9'],['Education','📚','#14b8a6'],['Subscriptions','🔁','#6366f1'],['Gifts & Donations','🎁','#f43f5e'],['Insurance','🛡️','#0d9488'],['Other','📦','#94a3b8']];
const EMOJIS='🛒 🍽️ ☕ 🍕 🍺 🚕 🚌 🚇 ⛽ 🚗 🅿️ 🏠 💡 💧 🔥 📶 📱 💻 💊 🏥 🦷 💪 🧘 🛍️ 👕 👟 💄 💇 🎬 🎮 🎵 🎉 📚 🎓 ✈️ 🏨 🧳 🔁 🎁 🙏 🛡️ 🐶 👶 🧸 🧹 🔧 💼 💳 🏦 📈 🧾 📦'.split(' ');
const COLORS=['#ef4444','#f97316','#f59e0b','#eab308','#84cc16','#22c55e','#10b981','#14b8a6','#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef','#ec4899','#f43f5e','#64748b','#94a3b8','#78716c'];
const PAY=['Cash','Card','Online','Transfer','Other'];
const CURRENCIES=[['INR','Indian rupee'],['USD','US dollar'],['EUR','Euro'],['GBP','British pound'],['AED','UAE dirham'],['ILS','Israeli shekel'],['SGD','Singapore dollar'],['AUD','Australian dollar'],['CAD','Canadian dollar'],['JPY','Japanese yen']];
const PERIODS=[['day','Day'],['week','Week'],['month','Month'],['quarter','Quarter'],['year','Year']];

/* ---------- helpers ---------- */
const $=s=>document.querySelector(s);
const uid=()=>(globalThis.crypto&&crypto.randomUUID)?crypto.randomUUID():Math.random().toString(36).slice(2,10)+Date.now().toString(36);
const pad=n=>String(n).padStart(2,'0');
const iso=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const parse=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const today=()=>iso(new Date());
const addDays=(d,n)=>{const x=new Date(d.getFullYear(),d.getMonth(),d.getDate());x.setDate(x.getDate()+n);return x};
const addMonths=(d,n,day)=>{const t=new Date(d.getFullYear(),d.getMonth()+n,1);const last=new Date(t.getFullYear(),t.getMonth()+1,0).getDate();t.setDate(Math.min(day==null?d.getDate():day,last));return t};
const daysBetween=(a,b)=>Math.round((b-a)/864e5);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sum=l=>l.reduce((a,x)=>a+x.amount,0);
const pctTxt=p=>`${Math.round(p*100)}%`;

/* ---------- state ---------- */
function defaultState(){return{version:1,categories:DEFAULT_CATS.map((c,i)=>({id:uid(),name:c[0],icon:c[1],color:c[2],order:i,archived:false})),expenses:[],budgets:{overall:0,cats:{}},recurring:[],settings:{currency:'INR',theme:'system',weekStart:1,stickyDate:true,allowFuture:true}}}
function load(){try{const s=JSON.parse(localStorage.getItem(KEY));if(s&&Array.isArray(s.categories)&&Array.isArray(s.expenses)){const d=defaultState();return Object.assign(d,s,{settings:Object.assign(d.settings,s.settings||{}),budgets:Object.assign(d.budgets,s.budgets||{})})}}catch(e){}return defaultState()}
let S=load();
function save(){try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){toast('Could not save on this device: storage is full')}if(sync)sync.schedule()}
let sync=null,account=null,syncState=cloudEnabled?'syncing':'local',syncErr='';
const UI={mode:store.get('expenses.mode')==='split'?'split':'personal',members:[],household:null,retry:null,loading:false,tab:'home',period:'month',anchor:today(),listLimit:40,trendGran:'month',trendCat:'all',barSel:null,moverMode:'mom',budgetAnchor:today(),lastDate:null};

const catById=id=>S.categories.find(c=>c.id===id)||{id,name:'Unknown',icon:'❔',color:'#94a3b8'};
const activeCats=()=>S.categories.filter(c=>!c.archived).sort((a,b)=>a.order-b.order);

/* ---------- money ---------- */
let _f0,_f2,_fk;
function fmts(){const c=S.settings.currency;if(_fk!==c){_fk=c;const loc=c==='INR'?'en-IN':undefined;_f0=new Intl.NumberFormat(loc,{style:'currency',currency:c,minimumFractionDigits:0,maximumFractionDigits:0});_f2=new Intl.NumberFormat(loc,{style:'currency',currency:c,minimumFractionDigits:2,maximumFractionDigits:2})}}
function money(n){fmts();const r=Math.round(n*100)/100;return(Number.isInteger(r)?_f0:_f2).format(r)}
function currSym(){fmts();const p=_f0.formatToParts(0).find(p=>p.type==='currency');return p?p.value:''}

/* ---------- periods ---------- */
function range(type,a0){const a=parse(a0);let s,e;
  if(type==='day'){s=a;e=a}
  else if(type==='week'){const off=(a.getDay()-Number(S.settings.weekStart)+7)%7;s=addDays(a,-off);e=addDays(s,6)}
  else if(type==='month'){s=new Date(a.getFullYear(),a.getMonth(),1);e=new Date(a.getFullYear(),a.getMonth()+1,0)}
  else if(type==='quarter'){const q=Math.floor(a.getMonth()/3);s=new Date(a.getFullYear(),q*3,1);e=new Date(a.getFullYear(),q*3+3,0)}
  else{s=new Date(a.getFullYear(),0,1);e=new Date(a.getFullYear(),11,31)}
  return{s:iso(s),e:iso(e),sd:s,ed:e}}
function shift(type,a0,n){const a=parse(a0);
  if(type==='day')return iso(addDays(a,n));if(type==='week')return iso(addDays(a,7*n));
  if(type==='month')return iso(addMonths(a,n,1));if(type==='quarter')return iso(addMonths(a,3*n,1));
  return iso(new Date(a.getFullYear()+n,0,1))}
const sd=(d,o)=>d.toLocaleDateString(undefined,o);
function rangeLabel(type,r){const y=new Date().getFullYear();
  if(type==='day'){const t=today();if(r.s===t)return'Today';if(r.s===iso(addDays(parse(t),-1)))return'Yesterday';return sd(r.sd,{weekday:'short',day:'numeric',month:'short',...(r.sd.getFullYear()!==y?{year:'numeric'}:{})})}
  if(type==='week'){const o={day:'numeric',month:'short'};return`${sd(r.sd,o)} - ${sd(r.ed,o)}${r.ed.getFullYear()!==y?' '+r.ed.getFullYear():''}`}
  if(type==='month')return sd(r.sd,{month:'long',year:'numeric'});
  if(type==='quarter')return`Q${Math.floor(r.sd.getMonth()/3)+1} ${r.sd.getFullYear()}`;
  return String(r.sd.getFullYear())}
function shortLabel(type,r){
  if(type==='day')return String(r.sd.getDate());
  if(type==='week')return sd(r.sd,{day:'numeric',month:'short'});
  if(type==='month')return sd(r.sd,{month:'short'});
  if(type==='quarter')return`Q${Math.floor(r.sd.getMonth()/3)+1} '${String(r.sd.getFullYear()).slice(2)}`;
  return String(r.sd.getFullYear())}
const inR=(r,list=S.expenses)=>list.filter(x=>x.date>=r.s&&x.date<=r.e);
function dayLabel(s){const t=today();let l;
  if(s===t)l='Today';else if(s===iso(addDays(parse(t),-1)))l='Yesterday';
  else{const d=parse(s);l=sd(d,{weekday:'short',day:'numeric',month:'short',...(d.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})})}
  return l}
function catTotals(list){const m={};for(const x of list)m[x.catId]=(m[x.catId]||0)+x.amount;return Object.entries(m).map(([id,v])=>({c:catById(id),v})).sort((a,b)=>b.v-a.v)}

/* ---------- budgets ---------- */
function budgetStatus(anchor){const r=range('month',anchor);const list=inR(r);const out=[];
  const tot=sum(list);if(S.budgets.overall>0)out.push({name:'Overall',icon:'💰',color:'#0a84ff',spent:tot,limit:S.budgets.overall,id:'overall'});
  for(const[id,lim]of Object.entries(S.budgets.cats)){if(!(lim>0))continue;const c=catById(id);if(c.archived)continue;out.push({name:c.name,icon:c.icon,color:c.color,spent:sum(list.filter(x=>x.catId===id)),limit:lim,id})}
  return out}
const pColor=(p,c)=>p>=1?'var(--danger)':p>=.8?'var(--warn)':(c||'var(--ok)');

/* ---------- recurring ---------- */
function occ(r,k){const s=parse(r.start);if(r.freq==='weekly')return addDays(s,7*k);if(r.freq==='monthly')return addMonths(s,k,s.getDate());return addMonths(s,12*k,s.getDate())}
function nextCount(r){let k=0;const t=today();while(k<5000&&iso(occ(r,k))<=t)k++;return k}
function genRecurring(){const t=today();let added=0;
  for(const r of S.recurring){if(!r.active)continue;r.count=r.count||0;let g=0;
    while(g++<1000){const d=iso(occ(r,r.count));if(d>t)break;S.expenses.push({id:`${r.id}:${r.gen||0}:${r.count}`,by:r.by,amount:r.amount,catId:r.catId,date:d,note:r.note||'',pay:r.pay||'',tags:[],recurringId:r.id,created:Date.now()});r.count++;added++}}
  if(added)save();return added}

/* ---------- rendering ---------- */
function seg(act,opts,cur){return`<div class="seg" role="tablist">${opts.map(([v,l])=>`<button data-act="${act}" data-arg="${v}" class="${v===cur?'on':''}">${l}</button>`).join('')}</div>`}
function changeChip(cur,prev,label){if(!(prev>0))return'';const p=(cur-prev)/prev;const up=p>=0;return`<span class="chg ${up?'up':'down'}">${up?'▲':'▼'} ${Math.abs(Math.round(p*100))}%</span> <span class="muted">${label}</span>`}
function donut(parts,total){const R=40,C=2*Math.PI*R;let off=0;
  const segs=parts.map(p=>{const len=total?p.v/total*C:0;const g=parts.length>1&&len>2?1.2:0;const s=`<circle r="${R}" cx="50" cy="50" fill="none" stroke="${p.c.color}" stroke-width="16" stroke-dasharray="${Math.max(0,len-g)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 50 50)"/>`;off+=len;return s}).join('');
  return`<svg viewBox="0 0 100 100" class="donut" role="img" aria-label="Spending by category"><circle r="${R}" cx="50" cy="50" fill="none" stroke="var(--line)" stroke-width="16"/>${segs}</svg>`}
function barChart(data,sel,interactive){const W=340,H=150,top=8,bot=20,n=data.length,bw=W/n,max=Math.max(1,...data.map(d=>d.v));
  const step=n>15?5:n>8&&data[0].label.length>3?2:1;let s=`<svg viewBox="0 0 ${W} ${H}" class="bars">`;
  const nz=data.filter(d=>d.v>0),avg=nz.length?nz.reduce((a,d)=>a+d.v,0)/n:0;
  data.forEach((d,i)=>{const h=d.v>0?Math.max(2,d.v/max*(H-top-bot)):0;const w=bw*.68,x=i*bw+(bw-w)/2,y=H-bot-h;
    if(interactive)s+=`<rect data-act="bar" data-arg="${i}" class="hit" x="${i*bw}" y="0" width="${bw}" height="${H}"/>`;
    s+=`<rect class="b ${i===sel?'sel':''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${Math.min(4,w/2).toFixed(1)}" pointer-events="none"/>`;
    if((n-1-i)%step===0)s+=`<text x="${(i*bw+bw/2).toFixed(1)}" y="${H-5}" text-anchor="middle" pointer-events="none">${esc(d.label)}</text>`});
  if(avg>0){const y=H-bot-avg/max*(H-top-bot);s+=`<line class="avg" x1="0" x2="${W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" pointer-events="none"/>`}
  return s+'</svg>'}
function expRow(x,showDate){const c=catById(x.catId);const t=today();
  const meta=[showDate?dayLabel(x.date):'',whoAdded(x.by),x.note,x.pay,(x.tags||[]).map(t=>'#'+t).join(' ')].filter(Boolean).map(esc).join(' · ');
  return`<button class="row" data-act="edit" data-arg="${x.id}"><span class="bubble" style="--c:${c.color}">${c.icon}</span><span class="grow"><span class="t1">${esc(c.name)}${x.recurringId?'<span class="badge">↻</span>':''}${x.date>t?'<span class="badge blue">upcoming</span>':''}</span>${meta?`<span class="t2">${meta}</span>`:''}</span><span class="amt">${money(x.amount)}</span></button>`}
function groupedRows(list,limit){const sorted=[...list].sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0));const shown=sorted.slice(0,limit);
  const days={};for(const x of sorted)days[x.date]=(days[x.date]||0)+x.amount;let h='',cur=null;
  for(const x of shown){if(x.date!==cur){cur=x.date;h+=`<div class="dayh"><span>${esc(dayLabel(x.date))}</span><span>${money(days[x.date])}</span></div>`}h+=expRow(x,false)}
  return{html:h,more:sorted.length-shown.length}}

let PTABS='';
// Top bar and tab bar follow the side the person is on: My expenses or Split with friends.
function chrome(){const split=UI.mode==='split',back=split&&inGroup();const mb=$('#menuBtn');if(!mb)return;
  mb.innerHTML=back?IC.back:IC.menu;mb.dataset.act=back?'sp_back':'menu';mb.setAttribute('aria-label',back?'Back to groups':'Menu');
  $('#topR').innerHTML=split?(back?`<button class="iconbtn" data-act="sp_gset" aria-label="Group settings">${IC.gear}</button>`:''):`<button class="iconbtn" data-act="search" aria-label="Search">${IC.search}</button>`;
  const tb=$('#tabbar');if(!PTABS)PTABS=tb.innerHTML;const want=split?'split':'personal';if(tb.dataset.kind!==want){tb.dataset.kind=want;tb.innerHTML=split?SPLIT_TABS:PTABS}}
function setMode(m,tab){UI.mode=m;store.set('expenses.mode',m);if(tab)UI.tab=tab;render();scrollTo(0,0)}
function render(){applyTheme();chrome();
  if(UI.mode==='split'){$('#title').textContent=splitTitle();paintSync();document.querySelectorAll('#tabbar .tab').forEach(b=>b.classList.toggle('on',b.dataset.arg===SV.tab));$('#view').innerHTML=renderSplit();return}
  $('#title').textContent={home:'Home',trends:'Trends',budgets:'Budgets',more:'More'}[UI.tab];paintSync();
  if(UI.loading&&UI.tab==='home'){$('#view').innerHTML=`<div class="card empty"><div class="em">${UI.loadMsg?'⚠️':'☁️'}</div><p style="white-space:pre-line">${esc(UI.loadMsg||'Loading your data…')}</p>${UI.loadMsg?'<button class="btn primary block" data-act="syncNow">Try again</button><div style="height:8px"></div><button class="btn block" data-act="signOut">Sign out</button>':''}</div>`;return}
  document.querySelectorAll('.tab').forEach(b=>b.classList.toggle('on',b.dataset.arg===UI.tab));
  $('#view').innerHTML={home:renderHome,trends:renderTrends,budgets:renderBudgets,more:renderMore}[UI.tab]()}

function renderHome(){
  if(!S.expenses.length)return`<div class="card empty"><div class="em">💸</div><h2 style="margin:6px 0 0">No expenses yet</h2><p>Tap + to add your first one. It takes three taps.</p><button class="btn primary block" data-act="add">Add expense</button><div style="height:8px"></div><button class="btn block" data-act="sample">Load sample data to explore</button></div>`;
  const P=UI.period,r=range(P,UI.anchor),t=today();const isCur=t>=r.s&&t<=r.e;
  const list=inR(r),total=sum(list);
  let pr=range(P,shift(P,UI.anchor,-1)),prevList=inR(pr),curCmp=total,cmpLabel=`vs previous ${P}`;
  if(isCur&&P!=='day'){const pe=iso(addDays(pr.sd,daysBetween(r.sd,parse(t))));const end=pe<pr.e?pe:pr.e;prevList=S.expenses.filter(x=>x.date>=pr.s&&x.date<=end);curCmp=sum(list.filter(x=>x.date<=t));cmpLabel=`vs same point last ${P}`}
  let h=seg('period',PERIODS,P);
  h+=`<div class="pnav"><button class="iconbtn" data-act="nav" data-arg="-1" aria-label="Previous">‹</button><button class="plabel" data-act="today">${esc(rangeLabel(P,r))}${isCur?'':'<small>Back to today</small>'}</button><button class="iconbtn" data-act="nav" data-arg="1" aria-label="Next">›</button></div>`;
  // alerts for this calendar month
  const warn=budgetStatus(t).filter(b=>b.spent/b.limit>=.8).sort((a,b)=>b.spent/b.limit-a.spent/a.limit);
  if(warn.length){const bad=warn.some(b=>b.spent>=b.limit);h+=`<button class="card alert ${bad?'bad':''}" data-act="tab" data-arg="budgets" style="display:block;width:100%;text-align:left"><b>${bad?'Over budget this month':'Close to budget this month'}</b><div class="t2" style="white-space:normal">${warn.slice(0,3).map(b=>`${esc(b.name)} ${pctTxt(b.spent/b.limit)}`).join(' · ')}</div></button>`}
  let bud='';if(P==='month'&&S.budgets.overall>0){const p=total/S.budgets.overall;bud=`<div class="bar lg" style="margin-top:12px"><i style="width:${Math.min(100,p*100)}%;background:${pColor(p)}"></i></div><div class="t2" style="margin-top:4px">${pctTxt(p)} of ${money(S.budgets.overall)} budget</div>`}
  h+=`<div class="card"><div class="muted small" style="font-weight:600">Spent</div><div class="big">${money(total)}</div><div class="sub">${changeChip(curCmp,sum(prevList),cmpLabel)} ${list.length?`<span class="muted">${prevList.length&&sum(prevList)>0?' · ':''}${list.length} expense${list.length>1?'s':''}</span>`:''}</div>${bud}</div>`;
  if(!list.length)return h+`<div class="card empty"><div class="em">🌤️</div><p>Nothing spent in this ${P}.</p><button class="btn primary" data-act="add">Add expense</button></div>`;
  const cats=catTotals(list);
  h+=`<div class="card"><h3>By category</h3><div class="donutwrap">${donut(cats,total)}</div>`;
  for(const{c,v}of cats){const lim=P==='month'?S.budgets.cats[c.id]:0;const p=lim>0?v/lim:v/total;
    h+=`<button class="row" data-act="cat" data-arg="${c.id}"><span class="bubble" style="--c:${c.color}">${c.icon}</span><span class="grow"><span class="t1">${esc(c.name)}</span><span class="bar" style="--c:${c.color}"><i style="width:${Math.min(100,p*100)}%;${lim>0?`background:${pColor(p,c.color)}`:''}"></i></span></span><span class="amt">${money(v)}<span class="t2">${lim>0?`${pctTxt(p)} of ${money(lim)}`:pctTxt(v/total)}</span></span></button>`}
  h+='</div>';
  const g=groupedRows(list,UI.listLimit);
  h+=`<div class="card"><h3>Spending</h3>${g.html}${g.more?`<button class="btn block" data-act="more" style="margin-top:10px">Show ${Math.min(g.more,40)} more</button>`:''}</div>`;
  return h}

function trendBuckets(G,catId){const n={day:30,week:12,month:12,quarter:8,year:5}[G];const out=[];const t=today();
  for(let i=n-1;i>=0;i--){const r=range(G,shift(G,t,-i));let l=inR(r);if(catId!=='all')l=l.filter(x=>x.catId===catId);out.push({r,v:sum(l),label:shortLabel(G,r),full:rangeLabel(G,r)})}return out}
function renderTrends(){
  if(!S.expenses.length)return`<div class="card empty"><div class="em">📈</div><p>Trends appear once you have a few expenses.</p><button class="btn" data-act="sample">Load sample data</button></div>`;
  const G=UI.trendGran,data=trendBuckets(G,UI.trendCat);const sel=UI.barSel==null||UI.barSel>=data.length?data.length-1:UI.barSel;
  const nz=data.filter(d=>d.v>0);const avg=data.reduce((a,d)=>a+d.v,0)/data.length;const hi=data.reduce((a,d)=>d.v>a.v?d:a,data[0]);
  let h=seg('gran',[['day','30 days'],['week','12 wks'],['month','12 mo'],['quarter','8 qtrs'],['year','5 yrs']],G);
  h+=`<div class="card"><select class="sel" data-change="trendCat" aria-label="Category"><option value="all">All categories</option>${activeCats().map(c=>`<option value="${c.id}" ${UI.trendCat===c.id?'selected':''}>${c.icon} ${esc(c.name)}</option>`).join('')}</select>
  <div class="selinfo" style="margin-top:14px"><span class="muted small" style="font-weight:600">${esc(data[sel].full)}</span><b>${money(data[sel].v)}</b></div>${barChart(data,sel,true)}
  <div class="t2" style="white-space:normal;margin-top:6px">Average ${money(Math.round(avg))} per ${G} (dashed line)${nz.length?` · Highest: ${esc(hi.full)}, ${money(hi.v)}`:''}. Tap a bar for details.</div></div>`;
  // where it goes over window
  const win={s:data[0].r.s,e:data[data.length-1].r.e};const wl=inR(win);const wc=catTotals(wl),wt=sum(wl);
  if(UI.trendCat==='all'&&wt>0){h+=`<div class="card"><h3>Where it goes <span class="muted">over this window</span></h3>`;for(const{c,v}of wc.slice(0,8))h+=`<button class="row" data-act="cat" data-arg="${c.id}"><span class="bubble" style="--c:${c.color}">${c.icon}</span><span class="grow"><span class="t1">${esc(c.name)}</span><span class="bar" style="--c:${c.color}"><i style="width:${v/wc[0].v*100}%"></i></span></span><span class="amt">${money(v)}<span class="t2">${pctTxt(v/wt)}</span></span></button>`;h+='</div>'}
  // movers
  const t=today(),td=parse(t),ms=new Date(td.getFullYear(),td.getMonth(),1);const yoy=UI.moverMode==='yoy';
  const ps=yoy?new Date(td.getFullYear()-1,td.getMonth(),1):addMonths(ms,-1,1);const pe0=addMonths(ps,0,td.getDate());
  const cur=inR({s:iso(ms),e:t}),prev=inR({s:iso(ps),e:iso(pe0)});
  const ids=new Set([...cur,...prev].map(x=>x.catId));const mv=[...ids].map(id=>{const a=sum(cur.filter(x=>x.catId===id)),b=sum(prev.filter(x=>x.catId===id));return{c:catById(id),a,b,d:a-b}});
  const ups=mv.filter(m=>m.d>0).sort((x,y)=>y.d-x.d).slice(0,5),downs=mv.filter(m=>m.d<0).sort((x,y)=>x.d-y.d).slice(0,5);
  const o={day:'numeric',month:'short'};const mrow=m=>`<button class="row" data-act="cat" data-arg="${m.c.id}"><span class="bubble" style="--c:${m.c.color}">${m.c.icon}</span><span class="grow"><span class="t1">${esc(m.c.name)}</span><span class="t2">${money(m.b)} → ${money(m.a)}</span></span><span class="amt"><span class="chg ${m.d>0?'up':'down'}">${m.d>0?'+':'-'}${money(Math.abs(m.d))}</span>${m.b>0?`<span class="t2">${m.d>0?'+':''}${Math.round(m.d/m.b*100)}%</span>`:'<span class="t2">new</span>'}</span></button>`;
  h+=`<div class="list-h">What changed</div>${seg('mover',[['mom','vs last month'],['yoy','vs last year']],UI.moverMode)}<div class="card"><div class="t2" style="white-space:normal;margin-bottom:6px">${sd(ms,o)} to ${sd(td,o)} compared with ${sd(ps,o)} to ${sd(pe0,{...o,...(yoy?{year:'numeric'}:{})})}: ${money(sum(cur))} vs ${money(sum(prev))}</div>`;
  h+=`<h3 style="margin-top:12px">Spending more</h3>${ups.length?ups.map(mrow).join(''):'<div class="t2">Nothing went up.</div>'}<h3 style="margin-top:16px">Spending less</h3>${downs.length?downs.map(mrow).join(''):'<div class="t2">Nothing went down.</div>'}</div>`;
  // insights
  const mr=range('month',t);const ml=inR({s:mr.s,e:t});const dayN=td.getDate(),dim=mr.ed.getDate();const mt=sum(ml);
  const big=ml.reduce((a,x)=>!a||x.amount>a.amount?x:a,null);const top=catTotals(ml)[0];
  const l90=inR({s:iso(addDays(td,-89)),e:t});const wd=[0,0,0,0,0,0,0];l90.forEach(x=>wd[parse(x.date).getDay()]+=x.amount);const bw=wd.indexOf(Math.max(...wd));
  const freq={};ml.forEach(x=>freq[x.catId]=(freq[x.catId]||0)+1);const fq=Object.entries(freq).sort((a,b)=>b[1]-a[1])[0];
  const wdName=i=>sd(new Date(2024,0,7+i),{weekday:'long'});
  h+=`<div class="list-h">This month so far</div><div class="grid2">
   <div class="stat"><div class="k">Daily average</div><div class="v">${money(Math.round(mt/dayN))}</div><div class="d">over ${dayN} day${dayN>1?'s':''}</div></div>
   <div class="stat"><div class="k">Projected month</div><div class="v">${money(Math.round(mt/dayN*dim))}</div><div class="d">at this pace</div></div>
   <div class="stat"><div class="k">Biggest expense</div><div class="v">${big?money(big.amount):'-'}</div><div class="d">${big?esc(catById(big.catId).name+(big.note?' · '+big.note:'')):'none yet'}</div></div>
   <div class="stat"><div class="k">Top category</div><div class="v">${top?top.c.icon+' '+money(top.v):'-'}</div><div class="d">${top?esc(top.c.name)+' · '+pctTxt(top.v/mt):'none yet'}</div></div>
   <div class="stat"><div class="k">Busiest weekday</div><div class="v">${l90.length?wdName(bw):'-'}</div><div class="d">last 90 days</div></div>
   <div class="stat"><div class="k">Most frequent</div><div class="v">${fq?catById(fq[0]).icon+' '+fq[1]+'×':'-'}</div><div class="d">${fq?esc(catById(fq[0]).name):'none yet'}</div></div></div>`;
  return h}

function renderBudgets(){
  const r=range('month',UI.budgetAnchor),t=today(),isCur=t>=r.s&&t<=r.e;const list=inR(r),tot=sum(list);
  let h=`<div class="pnav"><button class="iconbtn" data-act="bnav" data-arg="-1" aria-label="Previous month">‹</button><button class="plabel" data-act="btoday">${esc(rangeLabel('month',r))}${isCur?'':'<small>Back to this month</small>'}</button><button class="iconbtn" data-act="bnav" data-arg="1" aria-label="Next month">›</button></div>`;
  const ob=S.budgets.overall;
  if(ob>0){const p=tot/ob;const left=ob-tot;const dl=isCur?daysBetween(parse(t),r.ed)+1:0;
    h+=`<button class="card" data-act="setBudget" data-arg="overall" style="display:block;width:100%;text-align:left"><div class="muted small" style="font-weight:600">Monthly budget</div><div style="display:flex;justify-content:space-between;align-items:baseline"><span class="big">${money(tot)}</span><span class="muted">of ${money(ob)}</span></div><div class="bar lg"><i style="width:${Math.min(100,p*100)}%;background:${pColor(p)}"></i></div><div class="sub">${left>=0?`<b>${money(left)}</b> left`:`<b style="color:var(--danger)">${money(-left)}</b> over`}${isCur&&left>0?` <span class="muted">· ${money(Math.floor(left/dl))} per day for ${dl} day${dl>1?'s':''}</span>`:''}</div></button>`}
  else h+=`<div class="card"><b>Set a monthly budget</b><div class="t2" style="white-space:normal;margin:4px 0 12px">One total for the month. You can also set a limit per category below. You get a warning at 80% and at 100%.</div><button class="btn primary" data-act="setBudget" data-arg="overall">Set monthly budget</button></div>`;
  const cats=activeCats();const withB=cats.filter(c=>S.budgets.cats[c.id]>0).map(c=>({c,lim:S.budgets.cats[c.id],v:sum(list.filter(x=>x.catId===c.id))})).sort((a,b)=>b.v/b.lim-a.v/a.lim);
  const noB=cats.filter(c=>!(S.budgets.cats[c.id]>0)).map(c=>({c,v:sum(list.filter(x=>x.catId===c.id))})).sort((a,b)=>b.v-a.v);
  if(withB.length){h+=`<div class="list-h">Category budgets</div><div class="card">`;for(const{c,lim,v}of withB){const p=v/lim;h+=`<button class="row" data-act="setBudget" data-arg="${c.id}"><span class="bubble" style="--c:${c.color}">${c.icon}</span><span class="grow"><span class="t1">${esc(c.name)}</span><span class="bar"><i style="width:${Math.min(100,p*100)}%;background:${pColor(p,c.color)}"></i></span><span class="t2">${v<=lim?money(lim-v)+' left':money(v-lim)+' over'}</span></span><span class="amt">${money(v)}<span class="t2">of ${money(lim)}</span></span></button>`}h+='</div>'}
  h+=`<div class="list-h">No budget set</div><div class="card">`;for(const{c,v}of noB)h+=`<button class="row" data-act="setBudget" data-arg="${c.id}"><span class="bubble" style="--c:${c.color}">${c.icon}</span><span class="grow"><span class="t1">${esc(c.name)}</span><span class="t2">${money(v)} spent</span></span><span class="linkbtn">Set</span></button>`;h+='</div>';
  return h}

function renderMore(){const st=S.settings;const nRec=S.recurring.length,nCat=activeCats().length;const hasSample=S.expenses.some(x=>x.sample);
  const sw=(k,on)=>`<label class="switch"><input type="checkbox" data-set="${k}" ${on?'checked':''}><i></i></label>`;
  const acct=cloudEnabled&&account?`<div class="list-h">Account</div><div class="card" style="padding:4px 16px">
   <div class="setrow"><span class="grow"><span class="t1">${esc(account.email||'')}</span><span class="t2">${esc(syncText())}</span></span><button class="linkbtn" data-act="syncNow">Sync now</button></div>
   <button class="setrow" data-act="signOut"><span style="color:var(--danger)">Sign out</span><span></span></button></div>`+householdCard():'';
  return acct+`<div class="list-h">Manage</div><div class="card" style="padding:4px 16px">
   <button class="setrow" data-act="cats"><span>🗂️ Categories</span><span class="chev">${nCat} ›</span></button>
   <button class="setrow" data-act="recurring"><span>🔁 Recurring expenses</span><span class="chev">${nRec} ›</span></button>
   <button class="setrow" data-act="search"><span>🔍 Search and filter</span><span class="chev">›</span></button>
   <button class="setrow" data-act="goSplit"><span>👥 Split with friends</span><span class="chev">›</span></button></div>
  <div class="list-h">Settings</div><div class="card" style="padding:4px 16px">
   <div class="setrow"><span>Currency</span><select data-set="currency" aria-label="Currency">${CURRENCIES.map(([c,n])=>`<option value="${c}" ${st.currency===c?'selected':''}>${c} · ${n}</option>`).join('')}</select></div>
   <div class="setrow"><span>Appearance</span><select data-set="theme" aria-label="Appearance">${[['system','Match phone'],['light','Light'],['dark','Dark']].map(([v,l])=>`<option value="${v}" ${st.theme===v?'selected':''}>${l}</option>`).join('')}</select></div>
   <div class="setrow"><span>Week starts on</span><select data-set="weekStart" aria-label="Week starts on">${[[1,'Monday'],[0,'Sunday'],[6,'Saturday']].map(([v,l])=>`<option value="${v}" ${Number(st.weekStart)===v?'selected':''}>${l}</option>`).join('')}</select></div>
   <div class="setrow"><span>Remember last date<div class="t2">Handy when catching up on past days</div></span>${sw('stickyDate',st.stickyDate)}</div>
   <div class="setrow"><span>Allow future dates<div class="t2">Shown as "upcoming"</div></span>${sw('allowFuture',st.allowFuture)}</div></div>
  <div class="list-h">Your data</div><div class="card" style="padding:4px 16px">
   <button class="setrow" data-act="csv"><span>📄 Export to CSV</span><span class="chev">›</span></button>
   <button class="setrow" data-act="backup"><span>💾 Download backup</span><span class="chev">›</span></button>
   ${hasSample?`<button class="setrow" data-act="unsample"><span>🧪 Remove sample data</span><span class="chev">›</span></button>`:`<button class="setrow" data-act="sample"><span>🧪 Load sample data</span><span class="chev">›</span></button>`}
   </div>
  <p class="note">${cloudEnabled?'Saved to your account and kept on this device for offline use.':'Local mode: data is saved in this browser only. Connect Supabase to sync (see README).'}<br>${S.expenses.length} expenses stored.</p>
  <button class="linkbtn" data-act="advanced" style="display:block;margin:4px auto 24px;color:var(--muted);font-weight:500">Advanced</button>`}

/* ---------- advanced: restore and erase, for the head of the household only ---------- */
const isHead=()=>!UI.household||UI.household.role==='owner';
const headName=()=>{const m=(UI.members||[]).find(m=>m.role==='owner');return m?(m.user_id===(account&&account.id)?'you':m.display_name||m.email):'the person who created the household'};
function openAdvanced(){const hh=UI.household;
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Close</button><h2>Advanced</h2><span class="r"></span></div>
   ${isHead()?`<div class="list-h">Danger zone</div><div class="card" style="padding:4px 16px">
     <button class="setrow" data-do="restore"><span>♻️ Restore from backup<div class="t2">Replaces ${hh?'everything in '+esc(hh.name):'all data'} with a backup file</div></span><span class="chev">›</span></button>
     <button class="setrow" data-do="erase"><span style="color:var(--danger)">Erase all data<div class="t2">${hh?'Deletes every expense, category, budget and recurring item for everyone in '+esc(hh.name):'Deletes everything on this device'}</div></span><span class="chev">›</span></button></div>
     ${hh?'<p class="note">Only the head of the household (who created it) sees these options.</p>':''}`
    :`<div class="card empty"><div class="em">🔒</div><p>Restoring a backup and erasing all data can only be done by the head of the household: ${esc(headName())}.</p></div>`}`,
  {mount(sh,close){sh.addEventListener('click',e=>{const b=e.target.closest('[data-do]');if(!b)return;close();setTimeout(()=>b.dataset.do==='erase'?openErase():restore(),150)})}})}
// Erase needs the household's name (or ERASE) typed out, then a last confirmation.
function openErase(){if(!isHead())return toast('Only the head of the household can erase data');const hh=UI.household,word=hh?hh.name:'ERASE';
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>Erase all data</h2><span class="r"></span></div>
   <p style="white-space:normal">This deletes ${hh?`every expense, category, budget and recurring item of <b>${esc(hh.name)}</b>, for everyone in the household`:'everything on this device'}. Download a backup first if you may want it back.</p>
   <button class="btn block" data-do="backup">💾 Download backup first</button>
   <label class="fl">Type <b>${esc(word)}</b> to confirm</label><input class="field" id="ew" autocomplete="off" autocapitalize="off" spellcheck="false">
   <div class="actions"><button class="btn danger" data-do="erase" disabled style="flex:1">Erase everything</button></div><div class="err" id="err"></div>`,
  {mount(sh,close){const btn=sh.querySelector('[data-do=erase]'),inp=sh.querySelector('#ew');
    inp.addEventListener('input',()=>{btn.disabled=inp.value.trim().toLowerCase()!==word.trim().toLowerCase()});
    sh.addEventListener('click',e=>{const b=e.target.closest('[data-do]');if(!b)return;
      if(b.dataset.do==='backup')return backup();
      if(b.disabled||!isHead())return;
      if(!confirm('Last check: erase everything now?'))return;
      const snap=JSON.stringify(S);S=defaultState();commit();close();toast('Everything erased',snap)})}})}

/* ---------- sheets ---------- */
function openSheet(build,opts={}){const ov=document.createElement('div');ov.className='overlay';ov.innerHTML='<div class="sheet" role="dialog" aria-modal="true"></div>';const sh=ov.firstElementChild;
  const close=()=>closeSheet(ov);const paint=()=>{const st=sh.scrollTop;sh.innerHTML=build();opts.mount&&opts.mount(sh,close,ov);sh.scrollTop=st};
  if(opts.live)ov._paint=()=>{sh.innerHTML=build();opts.mount&&opts.mount(sh,close,ov)};
  ov.addEventListener('click',e=>{if(e.target===ov)close()});
  $('#toast').classList.remove('show');$('#sheets').append(ov);paint();document.body.style.overflow='hidden';requestAnimationFrame(()=>requestAnimationFrame(()=>ov.classList.add('open')));return ov}
function closeSheet(ov){ov=ov||[...document.querySelectorAll('.overlay')].pop();if(!ov||ov._closing)return;ov._closing=true;ov.classList.remove('open');setTimeout(()=>{ov.remove();if(!document.querySelector('.overlay'))document.body.style.overflow=''},260)}
function refreshSheets(){document.querySelectorAll('.overlay').forEach(o=>!o._closing&&o._paint&&o._paint())}
function commit(){save();render();refreshSheets()}
let toastT;
function toast(msg,snap){const t=$('#toast');t.innerHTML=`<span>${esc(msg)}</span>${snap?'<button>Undo</button>':''}`;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),snap?5000:2800);
  if(snap)t.querySelector('button').onclick=()=>{S=JSON.parse(snap);save();render();refreshSheets();t.classList.remove('show')}}

/* add / edit expense */
function openExpense(ex){
  if(UI.loading){toast('Loading your data, one moment');return}
  const st=ex?{amount:String(ex.amount),catId:ex.catId,date:ex.date,note:ex.note||'',pay:ex.pay||'',tags:(ex.tags||[]).join(', ')}
            :{amount:'',catId:null,date:(S.settings.stickyDate&&UI.lastDate)||today(),note:'',pay:'',tags:''};
  let more=!!(ex&&(ex.pay||(ex.tags&&ex.tags.length)));
  const cats=activeCats();if(ex&&!cats.some(c=>c.id===ex.catId))cats.push(catById(ex.catId));
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${ex?'Edit expense':'New expense'}</h2><span class="r"></span></div>
    <div class="amount" id="amt"></div><div class="err" id="err"></div>
    <div class="cats" id="cats">${cats.map(c=>`<button class="cat" data-cat="${c.id}" style="--c:${c.color}"><span class="em">${c.icon}</span><span class="nm">${esc(c.name)}</span></button>`).join('')}</div>
    <div class="chips" id="dates"></div>
    <div class="noterow"><input class="field compact" id="note" placeholder="Note (optional)" maxlength="120" autocomplete="off" value="${esc(st.note)}"><button class="morebtn" id="moreT" aria-expanded="${more}">${more?'Less':'+ Pay, tags'}</button></div>
    <div id="more" ${more?'':'hidden'}><div class="chips" id="pays"></div><input class="field" id="tags" placeholder="Tags, comma separated (e.g. goa trip)" autocomplete="off" value="${esc(st.tags)}"></div>
    <div class="keypad">${['1','2','3','4','5','6','7','8','9','.','0','⌫'].map(k=>`<button data-k="${k}" aria-label="${k==='⌫'?'Delete digit':k}">${k}</button>`).join('')}</div>
    <div class="actions">${ex?'<button class="btn danger" data-do="del">Delete</button>':'<button class="btn" data-do="again">Save + next</button>'}<button class="save" data-do="save">Save</button></div>`,
  {mount(sh,close,ov){
    const pAmt=()=>{const a=sh.querySelector('#amt');a.textContent=currSym()+(st.amount||'0');a.classList.toggle('empty',!st.amount)};
    const pCats=()=>sh.querySelectorAll('.cat').forEach(b=>b.classList.toggle('on',b.dataset.cat===st.catId));
    const pDates=()=>{const t=today(),y=iso(addDays(parse(t),-1));const other=st.date!==t&&st.date!==y;
      sh.querySelector('#dates').innerHTML=`<button class="chip ${st.date===t?'on':''}" data-d="${t}">Today</button><button class="chip ${st.date===y?'on':''}" data-d="${y}">Yesterday</button><label class="chip ${other?'on':''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg><span>${other?esc(sd(parse(st.date),{weekday:'short',day:'numeric',month:'short',year:parse(st.date).getFullYear()!==new Date().getFullYear()?'numeric':undefined}))+(st.date>t?' · upcoming':''):'Pick date'}</span><input type="date" id="dpick" value="${st.date}" ${S.settings.allowFuture?'':`max="${t}"`} aria-label="Pick date"></label>`;
      const dp=sh.querySelector('#dpick');dp.addEventListener('change',()=>{if(dp.value){st.date=dp.value;pDates()}});
      dp.addEventListener('click',()=>{try{dp.showPicker&&dp.showPicker()}catch(e){}})};
    const pPays=()=>{sh.querySelector('#pays').innerHTML=PAY.map(p=>`<button class="chip ${st.pay===p?'on':''}" data-p="${esc(p)}">${esc(p)}</button>`).join('')};
    pAmt();pCats();pDates();pPays();
    const err=m=>{const e=sh.querySelector('#err');e.textContent=m;e.classList.remove('shake');void e.offsetWidth;e.classList.add('shake')};
    sh.querySelector('#note').addEventListener('input',e=>st.note=e.target.value);
    sh.querySelector('#tags').addEventListener('input',e=>st.tags=e.target.value);
    const key=k=>{let a=st.amount;if(k==='⌫')a=a.slice(0,-1);else if(k==='.'){if(!a.includes('.'))a=(a||'0')+'.'}else{const[i,d]=a.split('.');if(d!==undefined){if(d.length<2)a+=k}else if(i==='0')a=k;else if(i.length<9)a+=k}st.amount=a;pAmt();sh.querySelector('#err').textContent=''};
    const submit=again=>{const a=parseFloat(st.amount);if(!st.catId)return err('Pick a category');if(!(a>0))return err('Enter an amount');
      if(!S.settings.allowFuture&&st.date>today())return err('Future dates are turned off in settings');
      const snap=JSON.stringify(S);const data={amount:Math.round(a*100)/100,catId:st.catId,date:st.date,note:st.note.trim(),pay:st.pay,tags:st.tags.split(',').map(s=>s.trim()).filter(Boolean)};
      if(ex){Object.assign(S.expenses.find(x=>x.id===ex.id)||{},data,{updated:Date.now()})}else S.expenses.push({id:uid(),by:me(),...data,created:Date.now()});
      UI.lastDate=st.date;commit();
      const c=catById(st.catId);let msg=ex?'Expense updated':`${money(data.amount)} · ${c.name} saved`;
      const bs=budgetStatus(st.date).find(b=>b.id===st.catId);if(bs){const p=bs.spent/bs.limit;if(p>=1)msg+=` · over ${c.name} budget`;else if(p>=.8)msg+=` · ${pctTxt(p)} of budget`}
      toast(msg,snap);
      if(again){st.amount='';st.catId=null;st.note='';st.tags='';st.pay='';sh.querySelector('#note').value='';sh.querySelector('#tags').value='';pAmt();pCats();pPays();sh.scrollTop=0}else close()};
    sh.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
      if(b.dataset.k)key(b.dataset.k);
      else if(b.dataset.cat){st.catId=b.dataset.cat;pCats();sh.querySelector('#err').textContent=''}
      else if(b.dataset.d){st.date=b.dataset.d;pDates()}
      else if(b.dataset.p!==undefined){st.pay=st.pay===b.dataset.p?'':b.dataset.p;pPays()}
      else if(b.id==='moreT'){more=!more;sh.querySelector('#more').hidden=!more;b.textContent=more?'Less':'+ Pay, tags';b.setAttribute('aria-expanded',more)}
      else if(b.dataset.do==='save')submit(false);
      else if(b.dataset.do==='again')submit(true);
      else if(b.dataset.do==='del'){const snap=JSON.stringify(S);S.expenses=S.expenses.filter(x=>x.id!==ex.id);commit();toast('Expense deleted',snap);close()}});
    ov._keypad=k=>{if(/^[0-9.]$/.test(k))key(k);else if(k==='Backspace')key('⌫');else if(k==='Enter')submit(false)};
  }});
}

function openCategory(id){openSheet(()=>{const c=catById(id);const P=UI.tab==='home'?UI.period:'month';const anchor=UI.tab==='home'?UI.anchor:today();const r=range(P,anchor);const list=inR(r).filter(x=>x.catId===id);
  const data=[];for(let i=5;i>=0;i--){const mr=range('month',shift('month',anchor,-i));data.push({v:sum(inR(mr).filter(x=>x.catId===id)),label:shortLabel('month',mr)})}
  const lim=S.budgets.cats[id];const g=groupedRows(list,200);
  return`<div class="sheet-h"><button class="link l" data-close>Close</button><h2>${c.icon} ${esc(c.name)}</h2><button class="link r" data-act="editCat" data-arg="${id}">Edit</button></div>
  <div class="card"><div class="muted small" style="font-weight:600">${esc(rangeLabel(P,r))}</div><div class="big">${money(sum(list))}</div><div class="sub muted">${list.length} expense${list.length===1?'':'s'}${lim>0?` · budget ${money(lim)} a month`:''}</div></div>
  <div class="card"><h3>Last 6 months</h3>${barChart(data,5,false)}<div class="t2">Average ${money(Math.round(data.reduce((a,d)=>a+d.v,0)/6))} a month</div></div>
  <div class="card">${g.html||'<div class="t2">No expenses in this period.</div>'}</div>
  <button class="btn primary block" data-act="addIn" data-arg="${id}">Add ${esc(c.name)} expense</button><div style="height:8px"></div>
  <button class="btn block" data-act="setBudget" data-arg="${id}">${lim>0?'Change':'Set'} monthly budget</button>`},{live:true})}

function openBudgetEdit(id){const isAll=id==='overall';const c=isAll?null:catById(id);const cur=isAll?S.budgets.overall:S.budgets.cats[id];
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${isAll?'Monthly budget':esc(c.icon+' '+c.name)}</h2><span class="r"></span></div>
   <label class="fl">Budget per month (${esc(currSym())})</label><input class="field" id="bv" inputmode="decimal" placeholder="0" value="${cur>0?cur:''}" autocomplete="off">
   <div class="t2" style="white-space:normal;margin:8px 2px">You get a warning at 80% and when you go over.</div>
   <div class="actions">${cur>0?'<button class="btn danger" id="brm">Remove</button>':''}<button class="save" id="bsave">Save</button></div><div class="err" id="err"></div>`,
  {mount(sh,close){const inp=sh.querySelector('#bv');setTimeout(()=>inp.focus(),300);
    const set=v=>{if(isAll)S.budgets.overall=v;else if(v>0)S.budgets.cats[id]=v;else delete S.budgets.cats[id];commit();close()};
    sh.querySelector('#bsave').onclick=()=>{const v=parseFloat(inp.value.replace(/,/g,''));if(!(v>0)){sh.querySelector('#err').textContent='Enter an amount above 0';return}set(Math.round(v*100)/100);toast('Budget saved')};
    inp.addEventListener('keydown',e=>{if(e.key==='Enter')sh.querySelector('#bsave').click()});
    const rm=sh.querySelector('#brm');if(rm)rm.onclick=()=>{set(0);toast('Budget removed')}}})}

function openCats(){openSheet(()=>{const act=activeCats(),arch=S.categories.filter(c=>c.archived);
  const row=(c,i,n)=>`<div class="row"><button class="bubble" style="--c:${c.color}" data-act="editCat" data-arg="${c.id}">${c.icon}</button><button class="grow" style="text-align:left" data-act="editCat" data-arg="${c.id}"><span class="t1">${esc(c.name)}</span><span class="t2">${S.expenses.filter(x=>x.catId===c.id).length} expenses</span></button>${n?`<span class="ord"><button data-act="catMove" data-arg="${c.id}:-1" ${i===0?'disabled':''} aria-label="Move up">↑</button><button data-act="catMove" data-arg="${c.id}:1" ${i===n-1?'disabled':''} aria-label="Move down">↓</button></span>`:''}</div>`;
  return`<div class="sheet-h"><button class="link l" data-close>Done</button><h2>Categories</h2><button class="link r" data-act="editCat" data-arg="">Add</button></div>
  <div class="card" style="padding:4px 16px">${act.map((c,i)=>row(c,i,act.length)).join('')}</div>
  ${arch.length?`<div class="list-h">Archived</div><div class="card" style="padding:4px 16px">${arch.map(c=>row(c,0,0)).join('')}</div>`:''}
  <p class="note">Archived categories keep their history but are hidden when you add expenses.</p>`},{live:true})}

function openCatEdit(id){const c=id?catById(id):null;const st=c?{name:c.name,icon:c.icon,color:c.color,archived:!!c.archived}:{name:'',icon:EMOJIS[0],color:COLORS[10],archived:false};
  const used=c?S.expenses.filter(x=>x.catId===id).length+S.recurring.filter(r=>r.catId===id).length:0;
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${c?'Edit category':'New category'}</h2><button class="link r" id="csave">Save</button></div>
  <div style="display:flex;align-items:center;gap:12px;margin-top:6px"><span class="bubble" id="prev" style="--c:${st.color};width:52px;height:52px;font-size:26px">${st.icon}</span><input class="field" id="cname" style="margin:0" placeholder="Category name" maxlength="30" value="${esc(st.name)}" autocomplete="off"></div>
  <label class="fl">Icon</label><div class="emojis">${EMOJIS.map(e=>`<button data-e="${e}" class="${e===st.icon?'on':''}">${e}</button>`).join('')}</div>
  <label class="fl">Colour</label><div class="colors">${COLORS.map(k=>`<button data-c="${k}" style="background:${k}" class="${k===st.color?'on':''}" aria-label="Colour ${k}"></button>`).join('')}</div>
  ${c?`<div class="card" style="padding:4px 16px;margin-top:18px"><div class="setrow"><span>Archived<div class="t2">Hide from the add screen, keep history</div></span><label class="switch"><input type="checkbox" id="carch" ${st.archived?'checked':''}><i></i></label></div></div>
  ${used?`<p class="note">In use by expenses or recurring items, so it can be archived but not deleted.</p>`:'<button class="btn danger block" id="cdel" style="margin-top:8px">Delete category</button>'}`:''}<div class="err" id="err"></div>`,
  {mount(sh,close){const prev=sh.querySelector('#prev');
    sh.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
      if(b.dataset.e){st.icon=b.dataset.e;prev.textContent=st.icon;sh.querySelectorAll('[data-e]').forEach(x=>x.classList.toggle('on',x===b))}
      if(b.dataset.c){st.color=b.dataset.c;prev.style.setProperty('--c',st.color);sh.querySelectorAll('[data-c]').forEach(x=>x.classList.toggle('on',x===b))}});
    sh.querySelector('#csave').onclick=()=>{const name=sh.querySelector('#cname').value.trim();if(!name){sh.querySelector('#err').textContent='Give it a name';return}
      if(S.categories.some(x=>x.id!==id&&x.name.toLowerCase()===name.toLowerCase())){sh.querySelector('#err').textContent='That name is already used';return}
      const arch=sh.querySelector('#carch');
      if(c)Object.assign(S.categories.find(x=>x.id===id),{name,icon:st.icon,color:st.color,archived:arch?arch.checked:false});
      else S.categories.push({id:uid(),by:me(),name,icon:st.icon,color:st.color,order:Math.max(-1,...S.categories.map(x=>x.order))+1,archived:false});
      commit();toast(c?'Category saved':'Category added');close()};
    const del=sh.querySelector('#cdel');if(del)del.onclick=()=>{const snap=JSON.stringify(S);S.categories=S.categories.filter(x=>x.id!==id);delete S.budgets.cats[id];commit();toast('Category deleted',snap);close()}}})}

function openRecurring(){openSheet(()=>{const fr={weekly:'Every week',monthly:'Every month',yearly:'Every year'};
  return`<div class="sheet-h"><button class="link l" data-close>Done</button><h2>Recurring</h2><button class="link r" data-act="editRec" data-arg="">Add</button></div>
  ${S.recurring.length?`<div class="card" style="padding:4px 16px">${S.recurring.map(r=>{const c=catById(r.catId);const nx=iso(occ(r,r.count||nextCount(r)));return`<button class="row" data-act="editRec" data-arg="${r.id}"><span class="bubble" style="--c:${c.color}">${c.icon}</span><span class="grow"><span class="t1">${esc(r.note||c.name)}${r.active?'':'<span class="badge">paused</span>'}</span><span class="t2">${fr[r.freq]} · next ${esc(dayLabel(nx))}</span></span><span class="amt">${money(r.amount)}</span></button>`}).join('')}</div>`
  :`<div class="card empty"><div class="em">🔁</div><p>Rent, subscriptions, bills: add them once and they are logged automatically on their date.</p><button class="btn primary" data-act="editRec" data-arg="">Add recurring expense</button></div>`}`},{live:true})}

function openRecEdit(id){const r=id?S.recurring.find(x=>x.id===id):null;
  const st=r?{...r}:{catId:null,amount:'',note:'',freq:'monthly',start:today(),pay:'',active:true};
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${r?'Edit recurring':'New recurring'}</h2><button class="link r" id="rsave">Save</button></div>
   <div class="cats">${activeCats().map(c=>`<button class="cat ${c.id===st.catId?'on':''}" data-cat="${c.id}" style="--c:${c.color}"><span class="em">${c.icon}</span><span class="nm">${esc(c.name)}</span></button>`).join('')}</div>
   <label class="fl">Amount (${esc(currSym())})</label><input class="field" id="ramt" inputmode="decimal" value="${st.amount||''}" placeholder="0" autocomplete="off">
   <label class="fl">Name</label><input class="field" id="rnote" maxlength="60" value="${esc(st.note)}" placeholder="e.g. Rent, Netflix" autocomplete="off">
   <label class="fl">How often</label><div class="seg" id="rfreq">${[['weekly','Weekly'],['monthly','Monthly'],['yearly','Yearly']].map(([v,l])=>`<button data-f="${v}" class="${st.freq===v?'on':''}">${l}</button>`).join('')}</div>
   <label class="fl">First date</label><input class="field" type="date" id="rstart" value="${st.start}">
   ${r?`<div class="card" style="padding:4px 16px;margin-top:14px"><div class="setrow"><span>Active</span><label class="switch"><input type="checkbox" id="ract" ${st.active?'checked':''}><i></i></label></div></div><button class="btn danger block" id="rdel">Delete rule</button><p class="note">Deleting the rule keeps the expenses it already added.</p>`:'<p class="note">Past dates from the first date until today are added right away.</p>'}<div class="err" id="err"></div>`,
  {mount(sh,close){
    sh.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
      if(b.dataset.cat){st.catId=b.dataset.cat;sh.querySelectorAll('.cat').forEach(x=>x.classList.toggle('on',x===b))}
      if(b.dataset.f){st.freq=b.dataset.f;sh.querySelectorAll('[data-f]').forEach(x=>x.classList.toggle('on',x===b))}});
    sh.querySelector('#rsave').onclick=()=>{const a=parseFloat(sh.querySelector('#ramt').value.replace(/,/g,''));const start=sh.querySelector('#rstart').value;const er=m=>sh.querySelector('#err').textContent=m;
      if(!st.catId)return er('Pick a category');if(!(a>0))return er('Enter an amount');if(!start)return er('Pick the first date');
      const snap=JSON.stringify(S);const note=sh.querySelector('#rnote').value.trim();let added=0;
      if(r){const changed=r.start!==start||r.freq!==st.freq;Object.assign(r,{catId:st.catId,amount:Math.round(a*100)/100,note,freq:st.freq,start,active:sh.querySelector('#ract').checked});if(changed){r.count=nextCount(r);r.gen=(r.gen||0)+1}added=genRecurring()}
      else{S.recurring.push({id:uid(),by:me(),catId:st.catId,amount:Math.round(a*100)/100,note,freq:st.freq,start,pay:'',active:true,count:0,gen:0});added=genRecurring()}
      commit();toast(added?`Saved · ${added} past expense${added>1?'s':''} added`:'Recurring expense saved',snap);close()};
    const del=sh.querySelector('#rdel');if(del)del.onclick=()=>{const snap=JSON.stringify(S);S.recurring=S.recurring.filter(x=>x.id!==id);commit();toast('Rule deleted',snap);close()}}})}

function openSearch(){const f={q:'',cat:'',from:'',to:'',min:'',max:''};
  openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Close</button><h2>Search</h2><span class="r"></span></div>
   <input class="field" id="sq" placeholder="Note, tag, payment or category" autocomplete="off" type="search">
   <select class="field sel" id="sc" style="margin-top:10px"><option value="">All categories</option>${S.categories.map(c=>`<option value="${c.id}">${c.icon} ${esc(c.name)}</option>`).join('')}</select>
   <div class="grid2"><div><label class="fl">From</label><input class="field" type="date" id="sf"></div><div><label class="fl">To</label><input class="field" type="date" id="st"></div>
   <div><label class="fl">Min amount</label><input class="field" id="smin" inputmode="decimal" autocomplete="off"></div><div><label class="fl">Max amount</label><input class="field" id="smax" inputmode="decimal" autocomplete="off"></div></div>
   <div class="card" id="sres"></div>`,
  {mount(sh,close,ov){const q=s=>sh.querySelector(s);
    const paint=()=>{const term=f.q.toLowerCase().trim(),mn=parseFloat(f.min),mx=parseFloat(f.max);
      const res=S.expenses.filter(x=>{if(f.cat&&x.catId!==f.cat)return false;if(f.from&&x.date<f.from)return false;if(f.to&&x.date>f.to)return false;if(mn>=0&&x.amount<mn)return false;if(mx>=0&&x.amount>mx)return false;
        if(term){const c=catById(x.catId);const hay=[x.note,x.pay,(x.tags||[]).join(' '),c.name].join(' ').toLowerCase();if(!hay.includes(term))return false}return true}).sort((a,b)=>b.date.localeCompare(a.date));
      const shown=res.slice(0,150);
      q('#sres').innerHTML=`<div class="dayh" style="padding-top:0"><span>${res.length} result${res.length===1?'':'s'}</span><span>${money(sum(res))}</span></div>${shown.map(x=>expRow(x,true)).join('')}${res.length>shown.length?`<p class="note">Showing the newest 150. Narrow the filters to see more.</p>`:''}`};
    [['#sq','q'],['#sc','cat'],['#sf','from'],['#st','to'],['#smin','min'],['#smax','max']].forEach(([s,k])=>{q(s).addEventListener('input',e=>{f[k]=e.target.value;paint()})});
    ov._paint=paint;paint();setTimeout(()=>q('#sq').focus(),300)}})}

/* ---------- data tools ---------- */
function download(name,text,type){const b=new Blob([text],{type});const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),2000)}
function exportCsv(){const q=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
  const rows=[['Date','Category','Amount','Currency','Payment','Tags','Note','Recurring']].concat([...S.expenses].sort((a,b)=>a.date.localeCompare(b.date)).map(x=>[x.date,catById(x.catId).name,x.amount,S.settings.currency,x.pay||'',(x.tags||[]).join('; '),x.note||'',x.recurringId?'yes':'']));
  download(`notebook-${today()}.csv`,'﻿'+rows.map(r=>r.map(q).join(',')).join('\n'),'text/csv');toast('CSV exported')}
function backup(){download(`notebook-backup-${today()}.json`,JSON.stringify(S,null,1),'application/json');toast('Backup downloaded')}
function restore(){if(!isHead())return toast('Only the head of the household can restore a backup');const i=document.createElement('input');i.type='file';i.accept='.json,application/json';i.onchange=()=>{const f=i.files[0];if(!f)return;f.text().then(t=>{let d;try{d=JSON.parse(t)}catch(e){return toast('That file is not a valid backup')}
  if(!d||!Array.isArray(d.categories)||!Array.isArray(d.expenses))return toast('That file is not a valid backup');
  if(!confirm(`Replace your current data with this backup (${d.expenses.length} expenses)?`))return;const snap=JSON.stringify(S);const def=defaultState();
  S=Object.assign(def,d,{settings:Object.assign(def.settings,d.settings||{}),budgets:Object.assign(def.budgets,d.budgets||{})});commit();toast('Backup restored',snap)})};i.click()}
function loadSample(){const snap=JSON.stringify(S);const id=n=>(S.categories.find(c=>c.name===n)||{}).id;const end=parse(today());const start=addMonths(end,-13,1);
  let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return(seed-1)/2147483646};const R=(a,b)=>Math.round((a+rnd()*(b-a))/10)*10;
  const plan=[['Groceries',.4,200,2200,['Card','Online']],['Dining Out',.28,250,1800,['Card','Online']],['Transport',.35,60,450,['Online','Cash']],['Fuel',.07,1500,3200,['Card']],['Shopping',.08,400,4500,['Card']],['Entertainment',.06,200,1400,['Card','Online']],['Health',.04,150,2500,['Online','Card']],['Gifts & Donations',.02,500,3000,['Online']],['Travel',.008,4000,18000,['Card']],['Education',.012,500,3000,['Transfer']],['Other',.05,80,900,['Cash','Online']]];
  const notes={Groceries:['Fruit','Vegetables','Supermarket','Milk & bread'],'Dining Out':['Lunch','Coffee','Dinner out','Takeaway'],Transport:['Taxi','Metro','Bus'],Shopping:['Home items','Clothes','Shoes'],Entertainment:['Movie','Concert'],Health:['Pharmacy','Doctor'],Travel:['Flights','Hotel']};
  const add=(cat,date,amt,pay)=>{const n=notes[cat];S.expenses.push({id:uid(),amount:amt,catId:id(cat),date:iso(date),note:n&&rnd()<.6?n[Math.floor(rnd()*n.length)]:'',pay,tags:cat==='Travel'?['trip']:[],created:Date.now(),sample:true})};
  for(let d=start;d<=end;d=addDays(d,1)){const wk=d.getDay()===0||d.getDay()===6;
    for(const[c,p,a,b,pays]of plan)if(rnd()<p*(wk&&c==='Dining Out'?1.8:1))add(c,d,R(a,b),pays[Math.floor(rnd()*pays.length)]);
    if(d.getDate()===1)add('Housing',d,25000,'Transfer');if(d.getDate()===5)add('Utilities',d,R(1800,3600),'Online');
    if(d.getDate()===10)add('Mobile & Internet',d,999,'Card');if(d.getDate()===15)add('Subscriptions',d,649,'Card');}
  if(!(S.budgets.overall>0)){S.budgets.overall=70000;Object.assign(S.budgets.cats,{[id('Dining Out')]:6000,[id('Groceries')]:14000,[id('Shopping')]:5000})}
  commit();toast('Sample data loaded',snap)}

/* ---------- theme ---------- */
const mq=matchMedia('(prefers-color-scheme: dark)');
function applyTheme(){const t=S.settings.theme==='system'?(mq.matches?'dark':'light'):S.settings.theme;document.documentElement.dataset.theme=t;document.querySelector('meta[name=theme-color]').content=t==='dark'?'#000000':'#f2f2f7'}
mq.addEventListener&&mq.addEventListener('change',applyTheme);

/* ---------- events ---------- */
document.addEventListener('click',e=>{
  const cl=e.target.closest('[data-close]');if(cl){closeSheet(cl.closest('.overlay'));return}
  const el=e.target.closest('[data-act]');if(!el)return;const a=el.dataset.act,arg=el.dataset.arg;
  if(a==='menu'){openDrawer();return}if(a.startsWith('sp_')){splitAct(a,arg);return}if(a==='goSplit'){setMode('split');return}
  switch(a){
    case'tab':UI.tab=arg;render();scrollTo(0,0);break;
    case'period':UI.period=arg;UI.listLimit=40;render();break;
    case'nav':UI.anchor=shift(UI.period,UI.anchor,Number(arg));UI.listLimit=40;render();break;
    case'today':UI.anchor=today();render();break;
    case'more':UI.listLimit+=40;render();break;
    case'add':openExpense();break;
    case'addIn':{openExpense();const sh=[...document.querySelectorAll('.overlay')].pop();const b=sh&&sh.querySelector(`.cat[data-cat="${arg}"]`);b&&b.click();break}
    case'edit':{const x=S.expenses.find(x=>x.id===arg);x&&openExpense(x);break}
    case'cat':openCategory(arg);break;
    case'search':openSearch();break;
    case'gran':UI.trendGran=arg;UI.barSel=null;render();break;
    case'bar':UI.barSel=Number(arg);render();break;
    case'mover':UI.moverMode=arg;render();break;
    case'bnav':UI.budgetAnchor=shift('month',UI.budgetAnchor,Number(arg));render();break;
    case'btoday':UI.budgetAnchor=today();render();break;
    case'setBudget':openBudgetEdit(arg);break;
    case'cats':openCats();break;
    case'editCat':openCatEdit(arg||null);break;
    case'catMove':{const[id,d]=arg.split(':');const l=activeCats();const i=l.findIndex(c=>c.id===id),j=i+Number(d);if(j<0||j>=l.length)break;const t=l[i].order;l[i].order=l[j].order;l[j].order=t;
      if(l[i].order===l[j].order)l.forEach((c,k)=>c.order=k);commit();break}
    case'recurring':openRecurring();break;
    case'editRec':openRecEdit(arg||null);break;
    case'csv':exportCsv();break;case'backup':backup();break;case'restore':restore();break;
    case'sample':loadSample();break;
    case'unsample':{const snap=JSON.stringify(S);S.expenses=S.expenses.filter(x=>!x.sample);commit();toast('Sample data removed',snap);break}
    case'syncNow':if(sync){if(UI.loading){UI.loadMsg='';render()}syncRefresh().then(ok=>toast(ok?'Up to date':syncText()))}break;
    case'signOut':signOut();break;
    case'hhShare':shareInvite();break;
    case'hhRename':renameHousehold();break;
    case'hhNewCode':newInviteCode();break;
    case'hhLeave':leaveHousehold();break;
    case'advanced':openAdvanced();break;
  }});
document.addEventListener('change',e=>{const el=e.target;if(splitChange(el))return;
  if(el.dataset.change==='trendCat'){UI.trendCat=el.value;UI.barSel=null;render();return}
  const k=el.dataset.set;if(!k)return;let v=el.type==='checkbox'?el.checked:el.value;if(k==='weekStart')v=Number(v);if(k==='theme')store.set('expenses.theme',v);S.settings[k]=v;commit()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){const d=document.querySelector('.dov');if(d&&d._close){d._close();return}}const ov=[...document.querySelectorAll('.overlay')].filter(o=>!o._closing).pop();if(!ov)return;
  if(e.key==='Escape'){closeSheet(ov);return}
  const tag=(document.activeElement&&document.activeElement.tagName)||'';if(ov._keypad&&!/INPUT|SELECT|TEXTAREA/.test(tag)&&!e.metaKey&&!e.ctrlKey){if(/^[0-9.]$/.test(e.key)||e.key==='Backspace'||e.key==='Enter'){e.preventDefault();ov._keypad(e.key)}}});
// roll date over at midnight and add due recurring items when the app comes back
let lastDay=today();document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')return;syncRefresh();const n=genRecurring();if(today()!==lastDay){if(UI.anchor===lastDay)UI.anchor=today();lastDay=today()}render();if(n)toast(`${n} recurring expense${n>1?'s':''} added`)});

/* ---------- boot ---------- */
function syncText(){return{local:'Local mode',syncing:'Syncing…',synced:'All changes saved',offline:'Offline: changes are saved on this phone and sync when you are back online',error:'Sync problem: '+(explainError(syncErr)||'try again later')}[syncState]||''}
function paintSync(){const b=$('#syncBadge');if(!b)return;const show=syncState==='offline'||syncState==='error'||syncState==='local';b.hidden=!show;b.textContent=syncState==='offline'?'Offline':syncState==='local'?'Local only':'Sync issue';b.className='badge'+(syncState==='error'?' bad':'');b.title=syncText()}

/* ---------- account ---------- */
function showWelcome(el){
  // First screen for a signed-out visitor: what the app is, in plain words, with no form on it. The sign-in form
  // opens only from a button, and the About and Privacy pages are plain public pages anyone can read.
  el.innerHTML=`<div class="authbox welcome"><div class="authlogo">📒</div><h1>Our Notebook</h1>
   <p class="muted">A small private notebook that a family and its friends use together to note shared household costs and trips, so everyone knows who paid for what.</p>
   <ul class="wlist">
    <li><b>Household notes.</b> Write down what the home spends and see simple monthly totals and budgets.</li>
    <li><b>Trips with friends.</b> Make a group, note who paid, and see who owes whom. Paying each other happens outside the app.</li>
    <li><b>History you can trust.</b> Every change in a group is kept in a log that members can read.</li>
   </ul>
   <p class="wnote">This is a personal project, not a company or a commercial service. It has no ads, sells nothing and never asks for card or bank details.</p>
   <button class="save" type="button" data-auth="in" style="width:100%">Open my notebook</button>
   <button class="linkbtn" type="button" data-auth="up">New here? Create an account</button>
   <p class="wlinks"><a href="/about.html">About</a> · <a href="/privacy.html">Privacy</a></p></div>`;
  el.querySelectorAll('[data-auth]').forEach(b=>b.onclick=()=>showAuth(b.dataset.auth))}
function showAuth(mode,msg,isErr){let el=$('#auth');if(!el){el=document.createElement('div');el.id='auth';document.body.append(el)}
  el.hidden=false;if(mode==='welcome')return showWelcome(el);
  const up=mode==='up';
  el.innerHTML=`<form class="authbox" novalidate><div class="authlogo">📒</div><h1>Our Notebook</h1>
   <p class="muted">A private notebook for keeping track of shared household costs and trips with family and friends.</p>
   <p class="authsub">${up?'Create your account. Only you and the people you invite can see your notebook.':'Sign in to open your notebook on any device.'}</p>
   <input class="field" type="email" name="email" placeholder="Email" autocomplete="email" required>
   <input class="field" type="password" name="password" placeholder="Password${up?' (at least 8 characters)':''}" autocomplete="${up?'new-password':'current-password'}" minlength="8" required>
   <div class="authmsg ${isErr?'bad':''}" role="status">${esc(msg||'')}</div>
   <button class="save" type="submit" style="width:100%">${up?'Create account':'Sign in'}</button>
   <button class="linkbtn" type="button" data-auth="${up?'in':'up'}">${up?'I already have an account':'New here? Create an account'}</button>
   ${up?'':'<button class="linkbtn small" type="button" data-auth="forgot">Forgot password?</button>'}
   <details class="about"><summary>About this app</summary>
    <p>Our Notebook is a small personal app made for one family and its friends. It is not a commercial service and is not linked to any other company or website.</p>
    <p>You sign up with your email and a password of your choice, and that is all it asks for. What you write is kept in a private database that only you, and the people you invite into your household or a group, can read.</p>
    <p>You can download a copy of your data at any time from the app.</p></details>
   <p class="wlinks"><a href="/about.html">About</a> · <a href="/privacy.html">Privacy</a></p></form>`;
  const f=el.querySelector('form');const em=f.email,pw=f.password;const prev=showAuth._email;if(prev)em.value=prev;
  const say=(m,bad)=>{const d=f.querySelector('.authmsg');d.textContent=m;d.classList.toggle('bad',!!bad)};
  f.addEventListener('click',e=>{const b=e.target.closest('[data-auth]');if(!b)return;showAuth._email=em.value;
    if(b.dataset.auth==='forgot'){if(!em.value)return say('Enter your email first, then tap "Forgot password?"',true);
      supabase.auth.resetPasswordForEmail(em.value.trim(),{redirectTo:location.origin}).then(({error})=>say(error?error.message:'Check your email for a link to set a new password.',!!error))}
    else showAuth(b.dataset.auth)});
  f.addEventListener('submit',async e=>{e.preventDefault();const email=em.value.trim(),password=pw.value;showAuth._email=email;
    if(!/^\S+@\S+\.\S+$/.test(email))return say('Enter a valid email',true);if(password.length<8)return say('The password needs at least 8 characters',true);
    const btn=f.querySelector('[type=submit]');btn.disabled=true;btn.textContent='One moment…';
    const{data,error}=up?await supabase.auth.signUp({email,password,options:{emailRedirectTo:location.origin}}):await supabase.auth.signInWithPassword({email,password});
    btn.disabled=false;btn.textContent=up?'Create account':'Sign in';
    if(error)return say(authMsg(error),true);
    try{localStorage.setItem('expenses.seen','1')}catch(e){}
    if(data.session)startUser(data.session.user);else showAuth('in','Almost done: open the confirmation email we sent you, then sign in here.')});
}
function hideAuth(){const el=$('#auth');if(el)el.hidden=true}

/* ---------- household ---------- */
const me=()=>account?account.id:undefined;
function memberName(id){if(!id)return'';if(account&&id===account.id)return'You';const m=(UI.members||[]).find(m=>m.user_id===id);if(!m)return'';return m.display_name||(m.email||'').split('@')[0]||'Member'}
function whoAdded(id){return(UI.members||[]).length>1?memberName(id):''}
function householdCard(){const h=UI.household;if(!h)return'';const ms=UI.members||[];
  return`<div class="list-h">Household</div><div class="card" style="padding:4px 16px">
   <button class="setrow" data-act="hhRename"><span class="grow"><span class="t1">🏠 ${esc(h.name)}</span><span class="t2">${ms.length} member${ms.length===1?'':'s'}</span></span><span class="chev">Rename ›</span></button>
   <div class="setrow"><span class="grow"><span class="t1">Invite code: <b style="letter-spacing:.08em">${esc(h.join_code)}</b></span><span class="t2" style="white-space:normal">Family members open the app, create their own account and enter this code.</span></span><button class="linkbtn" data-act="hhShare">Share</button></div>
   ${ms.map(m=>`<div class="setrow"><span class="grow"><span class="t1">${esc(m.user_id===me()?(m.display_name||'You')+' (you)':m.display_name||m.email)}</span><span class="t2">${esc(m.email)}${m.role==='owner'?' · created the household':''}</span></span></div>`).join('')}
   <button class="setrow" data-act="hhNewCode"><span>New invite code<div class="t2">The old code stops working</div></span><span class="chev">›</span></button>
   <button class="setrow" data-act="hhLeave"><span style="color:var(--danger)">Leave household</span><span></span></button></div>`}
const rpcError=e=>{const m=String((e&&e.message)||e||'');if(/invalid_code/.test(m))return"That code doesn't match any household. Check it with the person who invited you.";if(/already_in_household/.test(m))return'You are already in a household.';return explainError(m)};

async function fetchHousehold(){const r=await supabase.from('household_members').select('household_id,display_name,role,households(id,name,join_code)').eq('user_id',account.id);
  if(r.error)throw r.error;const m=r.data[0];if(!m||!m.households)return null;return{id:m.households.id,name:m.households.name,join_code:m.households.join_code,role:m.role}}
async function fetchMembers(){const r=await supabase.from('household_members').select('user_id,display_name,email,role,joined_at').order('joined_at');
  if(!r.error){UI.members=r.data;const mine=account&&r.data.find(m=>m.user_id===account.id);if(mine&&UI.household)UI.household.role=mine.role;if(UI.household)store.set(`expenses.hh.${account.id}`,{...UI.household,members:r.data})}}

async function startUser(user){if(account&&account.id===user.id)return;account=user;hideAuth();UI.loading=true;UI.loadMsg='';render();
  let hh;try{hh=await fetchHousehold()}catch(e){const c=store.get(`expenses.hh.${user.id}`);
    if(c){UI.members=c.members||[];return startHousehold(user,c)}
    syncState=isOffline(e)?'offline':'error';syncErr=String(e.message||e);afterStart(false);UI.retry=()=>{account=null;startUser(user)};return}
  if(!hh)return showHousehold();
  startHousehold(user,hh)}
const isOffline=e=>/fetch|network|offline|load failed|timeout/i.test(String((e&&e.message)||e||''));

function startHousehold(user,hh){UI.household={id:hh.id,name:hh.name,join_code:hh.join_code,role:hh.role};UI.retry=null;hideAuth();
  store.set(`expenses.hh.${user.id}`,{...UI.household,members:UI.members||[]});
  KEY=`expenses.state.${user.id}.${hh.id}`;const cached=store.get(KEY);S=load();S.settings.theme=store.get('expenses.theme')||S.settings.theme;UI.loading=!cached;render();
  sync=createSyncEngine({client:supabase,uid:user.id,hid:hh.id,store,getState:()=>S,
    applyRemote(r){const d=defaultState();S=Object.assign(d,{categories:r.categories,expenses:r.expenses,recurring:r.recurring,
      settings:Object.assign(d.settings,(r.prefs&&r.prefs.settings)||{},{theme:store.get('expenses.theme')||'system'}),budgets:Object.assign(d.budgets,(r.prefs&&r.prefs.budgets)||{})});
      store.set(KEY,S);UI.loading=false;render();refreshSheets();return S},
    isEmpty:r=>!r.categories.length&&!r.expenses.length&&!r.prefs,
    onStatus(s,e){syncState=s;syncErr=e?String(e.message||e):'';paintSync();if(UI.tab==='more'&&!document.querySelector('.overlay'))render()}});
  fetchMembers().then(render);
  sync.start().then(afterStart);
  startSplit({client:supabase,uid:user.id});
}

// Supabase's own messages, in words a friend signing up understands.
function authMsg(e){const m=String((e&&e.message)||e||'');
  if(/rate limit/i.test(m))return'Too many sign-ups right now: the app can only send a few confirmation emails an hour. Please try again in an hour.';
  if(/not confirmed/i.test(m))return'Open the confirmation email we sent you first (check spam too), then sign in.';
  if(/already registered|already been registered/i.test(m))return'This email already has an account. Tap "I already have an account" to sign in.';
  if(/invalid login/i.test(m))return'Wrong email or password.';
  return m}
function showHousehold(msg){let el=$('#auth');if(!el){el=document.createElement('div');el.id='auth';document.body.append(el)}el.hidden=false;UI.loading=false;
  const name=(account&&account.email||'').split('@')[0];
  let invited=false;try{invited=!!sessionStorage.getItem('expenses.join')}catch(e){}
  if(invited&&!el.dataset.full){
    // Opened from a split group invite: skip the family question. A private household is made for this person's
    // own expenses (they can join a family later from More > Household), and the group's join screen opens next.
    el.innerHTML=`<div class="authbox"><div class="authlogo">👥</div><h1>You're invited</h1><p class="muted">A friend invited you to a shared group for a trip or the home. Enter your name to continue.</p>
     <input class="field" id="hname" placeholder="Your name" maxlength="40" autocomplete="given-name" value="${esc(name.charAt(0).toUpperCase()+name.slice(1))}">
     <button class="save" id="hcreate" style="margin-top:12px">Continue</button>
     <div class="authmsg bad" role="status">${esc(msg||'')}</div>
     <button class="linkbtn" id="hfull">I also want to join my family's household</button><button class="linkbtn" id="hout">Sign out</button></div>`;
    const q=s=>el.querySelector(s);
    q('#hfull').onclick=()=>{el.dataset.full='1';showHousehold()};q('#hout').onclick=()=>signOut();
    q('#hcreate').onclick=async e=>{const dn=q('#hname').value.trim();if(!dn){q('.authmsg').textContent='Enter your name first';return}e.target.disabled=true;
      const{data,error}=await supabase.rpc('create_household',{p_name:`${dn}'s notebook`,p_display_name:dn});e.target.disabled=false;
      if(error){if(/already_in_household/.test(error.message)){const u=account;account=null;return startUser(u)}q('.authmsg').textContent=rpcError(error);return}
      UI.members=[];setMode('split');startHousehold(account,{id:data.id,name:data.name,join_code:data.join_code,role:'owner'})};
    return}
  el.innerHTML=`<div class="authbox"><div class="authlogo">🏠</div><h1>Your household</h1><p class="muted">Everyone in a household sees and adds to the same expenses.</p>
   <input class="field" id="hname" placeholder="Your name (shown to your family)" maxlength="40" autocomplete="given-name" value="${esc(name.charAt(0).toUpperCase()+name.slice(1))}">
   <div class="card" style="text-align:left;margin-top:16px"><h3>Join your family</h3><div class="t2" style="white-space:normal;margin:-4px 0 8px">Ask them for the invite code (in their app under More → Household).</div>
    <input class="field" id="hcode" placeholder="Invite code" maxlength="12" autocapitalize="characters" autocomplete="off" style="text-transform:uppercase;letter-spacing:.08em"><button class="btn primary block" id="hjoin" style="margin-top:10px">Join household</button></div>
   <div class="card" style="text-align:left"><h3>Or start a new one</h3>
    <input class="field" id="hhn" placeholder="Household name, e.g. Somani family" maxlength="40" autocomplete="off"><button class="btn block" id="hcreate" style="margin-top:10px">Create household</button></div>
   <div class="authmsg bad" role="status">${esc(msg||'')}</div>
   <button class="linkbtn" id="hout">Sign out</button></div>`;
  const q=s=>el.querySelector(s),say=m=>{q('.authmsg').textContent=m};
  const go=async(btn,fn,role)=>{const dn=q('#hname').value.trim();if(!dn)return say('Enter your name first');btn.disabled=true;const t=btn.textContent;btn.textContent='One moment…';
    const{data,error}=await fn(dn);btn.disabled=false;btn.textContent=t;
    if(error){if(/already_in_household/.test(error.message)){const u=account;account=null;return startUser(u)}return say(rpcError(error))}
    UI.members=[];startHousehold(account,{id:data.id,name:data.name,join_code:data.join_code,role:role||'member'});toast(`Welcome to ${data.name}`)};
  q('#hjoin').onclick=e=>{const c=q('#hcode').value.trim();if(!c)return say('Enter the invite code');go(e.target,dn=>supabase.rpc('join_household',{p_code:c,p_display_name:dn}))};
  q('#hcreate').onclick=e=>go(e.target,dn=>supabase.rpc('create_household',{p_name:q('#hhn').value.trim()||`${dn}'s household`,p_display_name:dn}),'owner');
  q('#hout').onclick=()=>signOut()}

async function shareInvite(){const h=UI.household;if(!h)return;const text=`Join "${h.name}" in Our Notebook: ${location.origin}\nCreate an account, then enter this invite code: ${h.join_code}`;
  if(navigator.share){try{await navigator.share({title:'Join our household',text});return}catch(e){if(e&&e.name==='AbortError')return}}
  try{await navigator.clipboard.writeText(text);toast('Invite copied. Paste it in a message')}catch(e){prompt('Copy this invite:',text)}}
function renameHousehold(){const h=UI.household;openSheet(()=>`<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>Household name</h2><span class="r"></span></div>
  <input class="field" id="hn" maxlength="40" value="${esc(h.name)}" autocomplete="off"><div class="actions"><button class="save" id="hns">Save</button></div><div class="err" id="err"></div>`,
  {mount(sh,close){sh.querySelector('#hns').onclick=async()=>{const n=sh.querySelector('#hn').value.trim();if(!n){sh.querySelector('#err').textContent='Enter a name';return}
    const{error}=await supabase.from('households').update({name:n}).eq('id',h.id);if(error){sh.querySelector('#err').textContent=rpcError(error);return}
    h.name=n;store.set(`expenses.hh.${account.id}`,{...h,members:UI.members});render();toast('Household renamed');close()}}})}
async function newInviteCode(){if(!confirm('Make a new invite code? The current code will stop working.'))return;const{data,error}=await supabase.rpc('new_join_code');
  if(error)return toast(rpcError(error));UI.household.join_code=data;render();toast('New invite code ready')}
async function leaveHousehold(){const h=UI.household;const alone=(UI.members||[]).length<=1;
  if(!confirm(alone?`You are the only member of "${h.name}". Leaving DELETES the household and all its expenses for good.\n\nDownload a backup first if you want to keep them (More → Download backup).\n\nDelete everything and leave?`:`Leave "${h.name}"? You will no longer see its expenses. The others keep them.`))return;
  const{error}=await supabase.rpc('leave_household');if(error)return toast(rpcError(error));
  if(sync)sync.reset();localStorage.removeItem(KEY);store.del(`expenses.hh.${account.id}`);sync=null;UI.household=null;UI.members=[];KEY='expenses.app.v1';S=defaultState();UI.tab='home';render();showHousehold()}
setInterval(()=>{if(document.visibilityState==='visible'&&sync&&!UI.loading&&!document.querySelector('.overlay'))syncRefresh()},30000);

function explainError(m){m=String(m||'');
  if(/household/i.test(m)&&/schema cache|does not exist|relation|PGRST20[25]|404|function/i.test(m))return'The household tables are missing. In Supabase, open SQL Editor and run supabase/002_households.sql, then tap Try again.';
  if(/schema cache|does not exist|relation|PGRST20[25]|404/i.test(m))return'The database tables are missing. In Supabase, open SQL Editor and run supabase/schema.sql and then supabase/002_households.sql, then tap Try again.';
  if(/api key|apikey|JWT|401|403|permission|unauthori/i.test(m))return'Supabase refused the key. Check VITE_SUPABASE_ANON_KEY in Vercel (use the publishable or anon key, not the secret one) and redeploy.';
  return m}
function afterStart(ok){if(!ok&&UI.loading){UI.loadMsg=syncState==='offline'?'Could not reach Supabase. Check your internet connection.\nIf you are online, check VITE_SUPABASE_URL in Vercel.\n('+syncErr+')':'Could not load your data.\n'+explainError(syncErr)+(explainError(syncErr)!==syncErr?'\n('+syncErr+')':'');render();return false}
  UI.loading=false;UI.loadMsg='';const n=genRecurring();render();if(n)toast(`${n} recurring expense${n>1?'s':''} added`);return ok}
function syncRefresh(){refreshSplit();if(!sync){if(UI.retry)UI.retry();return Promise.resolve(false)}if(UI.household)fetchMembers().then(()=>{if(!document.querySelector('.overlay'))render()});return UI.loading?sync.start().then(afterStart):sync.refresh()}
async function signOut(){if(((sync&&sync.pending)||splitPending())&&!confirm('Some changes have not reached the server yet and will be lost. Sign out anyway?'))return;
  await supabase.auth.signOut().catch(()=>{});if(sync)sync.reset();localStorage.removeItem(KEY);if(account)store.del(`expenses.hh.${account.id}`);
  stopSplit();sync=null;account=null;UI.household=null;UI.members=[];KEY='expenses.app.v1';S=defaultState();UI.tab='home';render();showAuth('in','Signed out.')}
function openNewPassword(){openSheet(()=>`<div class="sheet-h"><span class="l"></span><h2>New password</h2><span class="r"></span></div>
  <input class="field" type="password" id="np" placeholder="New password (at least 8 characters)" autocomplete="new-password">
  <div class="actions"><button class="save" id="npsave">Save password</button></div><div class="err" id="err"></div>`,
  {mount(sh,close){sh.querySelector('#npsave').onclick=async()=>{const v=sh.querySelector('#np').value;if(v.length<8){sh.querySelector('#err').textContent='At least 8 characters';return}
    const{error}=await supabase.auth.updateUser({password:v});if(error){sh.querySelector('#err').textContent=error.message;return}toast('Password updated');close()}}})}

function toastUndo(msg,undo){const t=$('#toast');t.innerHTML=`<span>${esc(msg)}</span><button>Undo</button>`;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),5000);
  t.querySelector('button').onclick=()=>{undo();t.classList.remove('show')}}
initSplit({esc,store,today,iso,parse,addDays,daysBetween,sd,dayLabel,seg,barChart,openSheet,closeSheet,refreshSheets,toast,toastUndo,download,CURRENCIES,
  render:()=>render(),mode:()=>UI.mode,setMode,openPersonalAdd:()=>openExpense(),currency:()=>S.settings.currency,client:()=>supabase,
  defaultName(){const m=(UI.members||[]).find(m=>account&&m.user_id===account.id);if(m&&m.display_name)return m.display_name;const n=(account&&account.email||'').split('@')[0];return n?n.charAt(0).toUpperCase()+n.slice(1):''}});
try{const j=new URLSearchParams(location.search).get('join');if(j){sessionStorage.setItem('expenses.join',j);history.replaceState(null,'',location.pathname)}}catch(e){}
async function boot(){
  if(!cloudEnabled){syncState='local';genRecurring();startSplit({client:null});render();return}
  render();
  supabase.auth.onAuthStateChange((ev,session)=>{
    if(ev==='PASSWORD_RECOVERY'&&session){startUser(session.user);setTimeout(openNewPassword,400)}
    else if(ev==='SIGNED_IN'&&session)setTimeout(()=>startUser(session.user),0);
  });
  const{data:{session}}=await supabase.auth.getSession();
  if(session){try{localStorage.setItem('expenses.seen','1')}catch(e){}startUser(session.user);return}
  // A new visitor sees the welcome page first; an invited friend goes straight to "Create account"; someone who
  // has used the app on this device before goes straight to sign in.
  let seen=false,invited=false;try{seen=!!localStorage.getItem('expenses.seen');invited=!!sessionStorage.getItem('expenses.join')}catch(e){}
  showAuth(invited?'up':seen?'in':'welcome');
}
addEventListener('online',()=>{syncRefresh()});
if('serviceWorker' in navigator&&import.meta.env.PROD)addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));
boot();
