// Split with friends: screens. Groups, a quick "who paid, how much, when, shared with whom" sheet,
// balances with the fewest payments to settle, friends, activity and your UPI ID.
import { allocate, sharesOf, balances, simplify, pairwise, toCents, fromCents } from './splitMath.js';
import { createSplitStore } from './splitStore.js';

let C = null;      // helpers from app.js
let SS = null;     // the data store
export const V = { tab: 'groups', gid: null, gtab: 'expenses', actg: null };
export function initSplit(ctx) { C = ctx; }

const AVC = ['#0a84ff', '#ff9f0a', '#30b158', '#bf5af2', '#ff375f', '#0fb5d6', '#d9a300', '#ac8e68', '#5e5ce6', '#e0533d'];
const GEMOJI = '🏖️ ✈️ 🏔️ 🏕️ 🚗 🏠 🎉 🍻 🍽️ 💑 ⚽ 🎓 🎂 🛳️ 🗺️ 👥'.split(' ');
const SPAY = ['UPI', 'Cash', 'Bank transfer', 'Card', 'Other'];
const UPI_RE = /^[\w.\-]{2,}@[a-zA-Z]{2,}$/;
export const IC = {
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  groups: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M16.5 14.6c2.6.2 4.4 1.9 5 4.9"/></svg>',
  friend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4.4 4.2-6.5 8-6.5s7 2.1 8 6.5"/></svg>',
  activity: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3-8 4 16 3-8h4"/></svg>',
};
export const SPLIT_TABS = `<div class="in"><button class="tab" data-act="sp_tab" data-arg="groups">${IC.groups}Groups</button><button class="tab" data-act="sp_tab" data-arg="friends">${IC.friend}Friends</button><div class="fabwrap"><button class="fab" data-act="sp_add" aria-label="Add a shared expense">${IC.plus}</button></div><button class="tab" data-act="sp_tab" data-arg="activity">${IC.activity}Activity</button><button class="tab" data-act="sp_tab" data-arg="me">${IC.gear}Me</button></div>`;

/* ---------- start, stop, refresh ---------- */
export function startSplit({ client, uid }) {
  if (SS && SS.me === (client ? uid : 'local')) return;
  SS = createSplitStore({ client, uid, store: C.store,
    onChange() { if (C.mode() === 'split' && !openInputs()) C.render(); C.refreshSheets(); },
    onStatus() { if (C.mode() === 'split' && !SS.loaded && !openInputs()) C.render(); } });
  if (!SS.local) SS.refresh().then(() => handleJoinLink());
  else handleJoinLink();
}
export function stopSplit() { if (SS) SS.reset(); SS = null; V.gid = null; V.tab = 'groups'; }
export function refreshSplit() { return SS ? SS.refresh() : Promise.resolve(false); }
export const splitPending = () => (SS ? SS.pending : 0);
const openInputs = () => { const a = document.activeElement; return a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && !a.closest('.overlay'); };

/* ---------- data helpers ---------- */
const D = () => SS.data;
const grp = id => D().groups.find(g => g.id === id);
const byAge = (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || (a.id < b.id ? -1 : 1);
const membersOf = gid => D().members.filter(m => m.group_id === gid).sort(byAge);
const itemsOf = gid => D().expenses.filter(x => x.group_id === gid);
const isMe = m => !!m && m.user_id === SS.me;
const meOf = g => membersOf(g.id).find(isMe) || { id: '__none__', name: 'You' };
const mem = (g, id) => membersOf(g.id).find(m => m.id === id) || { id, name: 'Someone', left_group: true };
const nm = (g, id) => (isMe(mem(g, id)) ? 'You' : mem(g, id).name);
const live = g => membersOf(g.id).filter(m => !m.left_group || isMe(m));
const sortX = l => [...l].sort((a, b) => b.expense_date.localeCompare(a.expense_date) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
const netOf = g => balances(itemsOf(g.id), membersOf(g.id).map(m => m.id));
const debts = g => (g.simplify ? simplify(netOf(g)) : pairwise(itemsOf(g.id)));
const spent = g => itemsOf(g.id).filter(x => x.kind === 'expense').reduce((a, x) => a + x.amount, 0);
const myShare = g => { const me = meOf(g).id; return itemsOf(g.id).filter(x => x.kind === 'expense').reduce((a, x) => a + (sharesOf(x)[me] || 0), 0); };
const lastActivity = g => itemsOf(g.id).reduce((a, x) => (String(x.updated_at || x.created_at || '') > a ? String(x.updated_at || x.created_at) : a), String(g.created_at || ''));
const code = g => (g.join_code || '').length === 8 ? g.join_code.slice(0, 4) + '-' + g.join_code.slice(4) : g.join_code || '';
const hash = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h); };
const colorOf = (g, m) => AVC[Math.max(0, membersOf(g.id).findIndex(x => x.id === m.id)) % AVC.length];
const myName = () => { for (const m of D().members) if (isMe(m)) return m.name; return C.defaultName() || 'Me'; };
const myUpi = () => { for (const m of D().members) if (isMe(m) && m.upi) return m.upi; return ''; };
const ts = v => (v ? new Date(v).getTime() : Date.now());

/* ---------- money in whole cents ---------- */
const _fm = {};
function cfmt(cur, d) { const k = cur + d; if (!_fm[k]) { const loc = cur === 'INR' ? 'en-IN' : undefined; try { _fm[k] = new Intl.NumberFormat(loc, { style: 'currency', currency: cur, minimumFractionDigits: d, maximumFractionDigits: d }); } catch (e) { _fm[k] = new Intl.NumberFormat(loc, { minimumFractionDigits: d, maximumFractionDigits: d }); } } return _fm[k]; }
export function cm(c, cur) { c = Math.round(c); return (c < 0 ? '−' : '') + cfmt(cur, Math.abs(c) % 100 === 0 ? 0 : 2).format(Math.abs(c) / 100); }
const csym = cur => { const p = cfmt(cur, 0).formatToParts(0).find(p => p.type === 'currency'); return p ? p.value : cur; };

/* ---------- small pieces ---------- */
function av(g, m, size = 30) {
  const label = isMe(m) ? myName() : m.name || '?';
  const ini = label.trim().split(/\s+/).map(w => [...w][0] || '').join('').slice(0, 2).toUpperCase() || '?';
  return `<span class="av" style="--c:${g ? colorOf(g, m) : AVC[hash(label) % AVC.length]};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px" aria-hidden="true">${C.esc(ini)}</span>`;
}
function balLine(v, cur, who) {
  if (v > 0) return `<span class="pos">${who ? C.esc(who) + ' gets back' : 'you get back'} ${cm(v, cur)}</span>`;
  if (v < 0) return `<span class="neg">${who ? C.esc(who) + ' owes' : 'you owe'} ${cm(-v, cur)}</span>`;
  return `<span class="muted">${who ? C.esc(who) + ' is settled up' : 'settled up'}</span>`;
}
function balAmt(v, cur) {
  if (v > 0) return `<span class="amt"><span class="t2 pos">you're owed</span><span class="pos">${cm(v, cur)}</span></span>`;
  if (v < 0) return `<span class="amt"><span class="t2 neg">you owe</span><span class="neg">${cm(-v, cur)}</span></span>`;
  return '<span class="amt"><span class="t2">settled up</span></span>';
}
const hasHistory = g => itemsOf(g.id).length > 0 || D().activity.some(a => a.group_id === g.id && a.action.startsWith('expense'));
function ago(t) { const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; const d = Math.floor(s / 86400); if (d < 7) return `${d} day${d > 1 ? 's' : ''} ago`; return C.sd(new Date(t), { day: 'numeric', month: 'short' }); }
function myTotals() { const owed = {}, owe = {}; for (const g of D().groups) { if (g.archived) continue; const v = netOf(g)[meOf(g).id] || 0; if (v > 0) owed[g.currency] = (owed[g.currency] || 0) + v; if (v < 0) owe[g.currency] = (owe[g.currency] || 0) - v; } return { owed, owe }; }
const curList = o => Object.entries(o).map(([c, v]) => cm(v, c)).join(' + ');
function onClick(sh, fn) { if (sh._onc) sh.removeEventListener('click', sh._onc); sh._onc = fn; sh.addEventListener('click', fn); }
const shake = (sh, msg) => { const e = sh.querySelector('.err'); if (!e) return C.toast(msg); e.textContent = msg; e.classList.remove('shake'); void e.offsetWidth; e.classList.add('shake'); };
export function explainSplitError(e) {
  const m = String((e && e.message) || e || '');
  if (/split_|schema cache|does not exist|PGRST20[25]|404|function/i.test(m) && !/member_not_in_group|name_taken|invalid_code/.test(m)) return 'The split tables are missing. In Supabase, open SQL Editor and run supabase/003_split.sql, then tap Try again.';
  if (/invalid_code/.test(m)) return "That code doesn't match any group. Check it with the friend who sent it.";
  if (/name_taken/.test(m)) return 'Someone already joined with that name. Pick another or add yourself with a new name.';
  if (/member_not_in_group/.test(m)) return 'Someone in this expense is no longer in the group.';
  if (/needs_cloud/.test(m)) return 'Joining friends needs the online app with an account.';
  if (/fetch|network|offline|timeout/i.test(m)) return 'No connection. Try again when you are online.';
  return m || 'Something went wrong';
}

/* ---------- screens ---------- */
export function splitTitle() { const g = V.gid && grp(V.gid); return V.tab === 'groups' ? (g ? g.name : 'Split') : { friends: 'Friends', activity: 'Activity', me: 'Split settings' }[V.tab]; }
export function inGroup() { return V.tab === 'groups' && !!V.gid && !!SS && !!grp(V.gid); }
export function renderSplit() {
  if (!SS) return '<div class="card empty"><div class="em">☁️</div><p>Loading…</p></div>';
  if (!SS.loaded) {
    const bad = SS.state === 'error' || SS.state === 'offline';
    return `<div class="card empty"><div class="em">${bad ? '⚠️' : '☁️'}</div><p style="white-space:pre-line">${C.esc(bad ? explainSplitError(SS.error) : 'Loading your groups…')}</p>${bad ? '<button class="btn primary block" data-act="sp_retry">Try again</button>' : ''}</div>`;
  }
  const g = V.gid && grp(V.gid); if (!g) V.gid = null;
  const warn = SS.state === 'error' && SS.error ? `<div class="card alert bad" style="white-space:normal"><b>Not saved to the cloud</b><div class="t2" style="white-space:normal">${C.esc(explainSplitError(SS.error))}</div><button class="linkbtn" data-act="sp_retry">Try again</button></div>` : '';
  return warn + (V.tab === 'groups' ? (g ? groupView(g) : groupsView()) : V.tab === 'friends' ? friendsView() : V.tab === 'activity' ? activityView() : meView());
}

function totalsCard() {
  const { owed, owe } = myTotals(); const a = Object.keys(owed).length, b = Object.keys(owe).length;
  if (!a && !b) return '<div class="card"><div class="muted small" style="font-weight:600">Overall</div><div class="big" style="font-size:24px">All settled up 🎉</div></div>';
  return `<div class="card"><div class="muted small" style="font-weight:600">Overall</div>${a ? `<div style="margin-top:2px"><span class="muted">You are owed</span> <b class="pos" style="font-size:22px">${curList(owed)}</b></div>` : ''}${b ? `<div style="margin-top:2px"><span class="muted">You owe</span> <b class="neg" style="font-size:22px">${curList(owe)}</b></div>` : ''}
   <div class="gbtns"><button class="btn primary" data-act="sp_settle">Settle up</button><button class="btn" data-act="sp_tab" data-arg="friends">By friend</button></div></div>`;
}
function groupRow(g, act = 'sp_group') {
  const v = netOf(g)[meOf(g).id] || 0, n = itemsOf(g.id).filter(x => x.kind === 'expense').length;
  return `<button class="row" data-act="${act}" data-arg="${g.id}"><span class="bubble" style="--c:#0a84ff;width:46px;height:46px;font-size:24px;border-radius:14px">${C.esc(g.emoji || '👥')}</span><span class="grow"><span class="t1">${C.esc(g.name)}</span><span class="t2">${live(g).length} people · ${n} expense${n !== 1 ? 's' : ''}${g.archived ? ' · archived' : ''}</span></span>${balAmt(v, g.currency)}</button>`;
}
function groupsView() {
  const all = D().groups;
  if (!all.length) return `<div class="card empty"><div class="em">👥</div><h2 style="margin:6px 0 0">Split with friends</h2><p>Going on a trip, sharing a flat or out for dinner? Make a group, add who paid and who shared it, and the app works out who owes whom.</p>
    <button class="btn primary block" data-act="sp_newg">Create a group</button><div style="height:8px"></div><button class="btn block" data-act="sp_join">Join with a code</button></div>${SS.local ? '<p class="note">Local mode: groups stay on this device. Sign in to share them with friends.</p>' : ''}`;
  const act = all.filter(g => !g.archived).sort((a, b) => lastActivity(b).localeCompare(lastActivity(a))), arch = all.filter(g => g.archived);
  let h = totalsCard();
  h += `<div class="list-h">Groups</div><div class="card" style="padding:4px 16px">${act.length ? act.map(g => groupRow(g)).join('') : '<div class="t2" style="padding:12px 0">No active groups.</div>'}</div>`;
  h += '<div class="gbtns"><button class="btn primary" data-act="sp_newg">＋ New group</button><button class="btn" data-act="sp_join">Join with a code</button></div>';
  if (arch.length) h += `<div class="list-h">Archived</div><div class="card" style="padding:4px 16px">${arch.map(g => groupRow(g)).join('')}</div>`;
  return h;
}

function groupView(g) {
  const me = meOf(g), net = netOf(g), cur = g.currency, v = net[me.id] || 0;
  let h = `<div class="card"><div class="ghead"><span class="bubble" style="--c:#0a84ff">${C.esc(g.emoji || '👥')}</span><div class="grow"><span class="t2">${C.esc(cur)} · ${live(g).length} people</span><div class="avs" style="margin-top:4px">${live(g).slice(0, 8).map(m => av(g, m, 28)).join('')}</div></div></div>
   <div style="margin-top:12px;font-size:17px;font-weight:700">${balLine(v, cur)}</div>
   <div class="gstats"><div><div class="k">Group spent</div><div class="v">${cm(spent(g), cur)}</div></div><div><div class="k">Your share</div><div class="v">${cm(myShare(g), cur)}</div></div></div>
   <div class="gbtns"><button class="btn primary" data-act="sp_settle" data-arg="${g.id}">Settle up</button><button class="btn" data-act="sp_add">＋ Expense</button><button class="btn" data-act="sp_share" data-arg="${g.id}">Share</button></div></div>`;
  h += C.seg('sp_gtab', [['expenses', 'Expenses'], ['balances', 'Balances'], ['stats', 'Stats'], ['people', 'People']], V.gtab);
  // Friends who have not opened the app yet: one tap to send them the invite link.
  const away = SS.local ? [] : live(g).filter(m => !m.user_id);
  if (away.length) h += `<div class="card invitebar"><span class="grow t2" style="white-space:normal">${C.esc(away.slice(0, 3).map(m => m.name).join(', ') + (away.length > 3 ? ` and ${away.length - 3} more` : ''))} ${away.length > 1 ? 'are' : 'is'} not on the app yet. Send the link so they can add expenses too.</span><button class="btn primary" data-act="sp_invite" data-arg="${g.id}">Invite</button></div>`;
  if (V.gtab === 'balances') return h + balancesView(g, net);
  if (V.gtab === 'stats') return h + statsView(g);
  if (V.gtab === 'people') return h + peopleView(g, net);
  // Expenses deleted from this group stay in the list, greyed out, so a delete is never silent.
  const live0 = new Set(itemsOf(g.id).map(x => x.id)), gone = new Map();
  for (const a of D().activity) if (a.group_id === g.id && a.action === 'expense_deleted' && a.before && !live0.has(a.item_id)) gone.set(a.item_id, a);
  const showDel = !!C.store.get('expenses.split.showDeleted');
  const list = sortX([...itemsOf(g.id), ...(showDel ? [...gone.values()].map(a => ({ ...a.before, amount: Number(a.before.amount), _del: a })) : [])]);
  const delLink = gone.size ? `<button class="linkbtn" data-act="sp_showdel" style="display:block;margin:10px auto 0">${showDel ? 'Hide deleted expenses' : `Show deleted expenses (${gone.size})`}</button>` : '';
  if (!list.length) return h + `<div class="card empty"><div class="em">🧾</div><p>No expenses yet. Tap + to add the first one.</p><button class="btn primary" data-act="sp_add">Add expense</button></div>` + delLink;
  let d0 = null, body = '';
  for (const x of list) { if (x.expense_date !== d0) { d0 = x.expense_date; body += `<div class="dayh"><span>${C.esc(C.dayLabel(d0))}</span></div>`; } body += itemRow(x, g); }
  return h + `<div class="card">${body}</div>${delLink}<button class="btn block" data-act="sp_ghist" data-arg="${g.id}" style="margin-top:10px">🕘 Group history</button>`;
}
function itemRow(x, g) {
  if (x._del) return `<button class="row hgone" data-act="sp_hist" data-arg="${x._del.id}"><span class="bubble" style="--c:#8e8e93">🗑️</span><span class="grow"><span class="t1">${C.esc(x.kind === 'payment' ? `${nm(g, x.paid_by)} paid ${nm(g, x.to_member)}` : x.note || cm(x.amount, g.currency) + ' expense')} <span class="left-tag">deleted</span></span><span class="t2">Deleted by ${C.esc(hWho(x._del))} · ${C.esc(ago(ts(x._del.at)))}</span></span><span class="amt t2">${cm(x.amount, g.currency)}</span></button>`;
  const me = meOf(g).id;
  if (x.kind === 'payment') return `<button class="row" data-act="sp_x" data-arg="${x.id}"><span class="bubble" style="--c:#34c759">💸</span><span class="grow"><span class="t1">${C.esc(nm(g, x.paid_by))} paid ${C.esc(nm(g, x.to_member))}</span><span class="t2">${C.esc([x.method, x.note].filter(Boolean).join(' · ') || 'Payment')}</span></span><span class="amt">${cm(x.amount, g.currency)}</span></button>`;
  const sh = sharesOf(x), mine = (x.paid_by === me ? x.amount : 0) - (sh[me] || 0), n = Object.keys(sh).length;
  const right = x.paid_by !== me && !sh[me] ? '<span class="amt"><span class="t2">not involved</span></span>'
    : mine > 0 ? `<span class="amt"><span class="t2 pos">you lent</span><span class="pos">${cm(mine, g.currency)}</span></span>`
    : mine < 0 ? `<span class="amt"><span class="t2 neg">you borrowed</span><span class="neg">${cm(-mine, g.currency)}</span></span>`
    : `<span class="amt"><span class="t2">your share</span>${cm(sh[me] || 0, g.currency)}</span>`;
  return `<button class="row" data-act="sp_x" data-arg="${x.id}">${av(g, mem(g, x.paid_by), 38)}<span class="grow"><span class="t1">${C.esc(x.note || `${cm(x.amount, g.currency)} expense`)}</span><span class="t2">${C.esc(nm(g, x.paid_by))} paid ${cm(x.amount, g.currency)} · ${n === live(g).length ? 'everyone' : n + (n === 1 ? ' person' : ' people')}</span></span>${right}</button>`;
}
function balancesView(g, net) {
  const cur = g.currency, max = Math.max(1, ...Object.values(net).map(Math.abs));
  let h = `<div class="card"><h3>Balances</h3>${membersOf(g.id).filter(m => !m.left_group || net[m.id] || isMe(m)).map(m => { const v = net[m.id] || 0; return `<div class="row">${av(g, m, 36)}<span class="grow"><span class="t1">${C.esc(isMe(m) ? 'You' : m.name)}${m.left_group && !isMe(m) ? '<span class="left-tag">left</span>' : ''}</span><span class="t2">${balLine(v, cur, isMe(m) ? '' : m.name)}</span><span class="bar" style="--c:${v >= 0 ? 'var(--ok)' : '#ff7a00'}"><i style="width:${Math.abs(v) / max * 100}%"></i></span></span></div>`; }).join('')}</div>`;
  const Dd = debts(g);
  h += `<div class="card"><h3>${g.simplify ? 'Fewest payments to settle' : 'Who pays back whom'}</h3>`;
  if (!Dd.length) h += '<div class="celebrate"><div class="em">🎉</div>Everyone is settled up</div>';
  for (const d of Dd) {
    const to = mem(g, d.to), from = mem(g, d.from);
    h += `<div class="payrow"><span class="who">${av(g, from, 26)}<span>${C.esc(nm(g, d.from))}</span><span class="arrow">→</span>${av(g, to, 26)}<span>${C.esc(nm(g, d.to))}</span></span><b style="font-variant-numeric:tabular-nums">${cm(d.amount, cur)}</b></div>
     <div class="payacts">${g.currency === 'INR' && isMe(from) && to.upi ? `<button class="sbtn upi" data-act="sp_rec" data-arg="${g.id}|${d.from}|${d.to}|${d.amount}">Pay with UPI</button>` : ''}${isMe(to) ? `<button class="sbtn" data-act="sp_remind" data-arg="${g.id}|${d.from}|${d.amount}">Remind</button>` : ''}<button class="sbtn primary" data-act="sp_rec" data-arg="${g.id}|${d.from}|${d.to}|${d.amount}">Record payment</button></div>`;
  }
  h += `<div class="setrow" style="border-bottom:0"><span>Simplify debts<div class="t2" style="white-space:normal">On: the fewest payments. Off: everyone pays back exactly the people who paid for them.</div></span><label class="switch"><input type="checkbox" data-gsimp="${g.id}" ${g.simplify ? 'checked' : ''}><i></i></label></div></div>
   <button class="btn block" data-act="sp_share" data-arg="${g.id}">Share summary</button>`;
  return h;
}
function statsView(g) {
  const cur = g.currency, ex = itemsOf(g.id).filter(x => x.kind === 'expense');
  if (!ex.length) return '<div class="card empty"><div class="em">📊</div><p>Stats show up once the group has expenses.</p></div>';
  const total = spent(g), dates = ex.map(x => x.expense_date).sort();
  const days = C.daysBetween(C.parse(dates[0]), C.parse(dates[dates.length - 1])) + 1;
  const big = ex.reduce((a, x) => (!a || x.amount > a.amount ? x : a), null);
  let h = `<div class="grid2" style="margin-top:12px"><div class="stat"><div class="k">Total spent</div><div class="v">${cm(total, cur)}</div><div class="d">${ex.length} expenses</div></div>
   <div class="stat"><div class="k">Per person</div><div class="v">${cm(total / Math.max(1, live(g).length), cur)}</div><div class="d">${live(g).length} people</div></div>
   <div class="stat"><div class="k">Per day</div><div class="v">${cm(total / days, cur)}</div><div class="d">over ${days} day${days > 1 ? 's' : ''}</div></div>
   <div class="stat"><div class="k">Biggest</div><div class="v">${cm(big.amount, cur)}</div><div class="d">${C.esc(big.note || nm(g, big.paid_by) + ' paid')}</div></div></div>`;
  const pd = {}, us = {};
  for (const x of ex) { pd[x.paid_by] = (pd[x.paid_by] || 0) + x.amount; for (const [k, v] of Object.entries(sharesOf(x))) us[k] = (us[k] || 0) + v; }
  const mx = Math.max(1, ...Object.values(pd), ...Object.values(us));
  h += `<div class="card"><h3>Who paid, who used</h3><div class="legend"><span><i style="background:var(--accent)"></i>Paid</span><span><i style="background:#ff9f0a"></i>Share</span></div>${membersOf(g.id).filter(m => pd[m.id] || us[m.id]).map(m => `<div class="row" style="align-items:flex-start">${av(g, m, 32)}<span class="grow"><span class="t1">${C.esc(isMe(m) ? 'You' : m.name)}</span><span class="pbar"><i style="width:${(pd[m.id] || 0) / mx * 100}%;background:var(--accent)"></i></span><span class="pbar"><i style="width:${(us[m.id] || 0) / mx * 100}%;background:#ff9f0a"></i></span></span><span class="amt">${cm(pd[m.id] || 0, cur)}<span class="t2">used ${cm(us[m.id] || 0, cur)}</span></span></div>`).join('')}</div>`;
  const n = Math.min(days, 31), s0 = C.addDays(C.parse(dates[dates.length - 1]), -(n - 1)), data = [];
  for (let i = 0; i < n; i++) { const d = C.iso(C.addDays(s0, i)); data.push({ v: ex.filter(x => x.expense_date === d).reduce((a, x) => a + x.amount, 0), label: String(C.addDays(s0, i).getDate()) }); }
  return h + `<div class="card"><h3>By day</h3>${C.barChart(data, -1, false)}</div><button class="btn block" data-act="sp_csv" data-arg="${g.id}">Export this group to CSV</button>`;
}
function peopleView(g, net) {
  let h = `<div class="card" style="padding:4px 16px">${membersOf(g.id).map(m => `<button class="row" data-act="sp_member" data-arg="${m.id}">${av(g, m, 36)}<span class="grow"><span class="t1">${C.esc(isMe(m) ? m.name + ' (you)' : m.name)}${m.left_group && !isMe(m) ? '<span class="left-tag">left</span>' : ''}</span><span class="t2">${m.user_id ? 'On the app' : 'Not on the app yet'}${m.upi ? ' · UPI ' + C.esc(m.upi) : ''}</span></span><span class="amt">${net[m.id] ? cm(Math.abs(net[m.id]), g.currency) : ''}<span class="t2">${net[m.id] > 0 ? 'gets back' : net[m.id] < 0 ? 'owes' : 'settled'}</span></span></button>`).join('')}</div>
   <button class="btn block" data-act="sp_addm" data-arg="${g.id}">＋ Add people</button>`;
  if (!SS.local) h += `<div class="card" style="margin-top:12px"><h3>Invite with a link</h3><div class="t2" style="white-space:normal">Friends open the link, sign in and pick their name. Their past balances carry over.</div><div class="codebox">${C.esc(code(g))}</div><div class="fbtn"><button class="btn primary" data-act="sp_invite" data-arg="${g.id}">Share invite</button><button class="btn" data-act="sp_newcode" data-arg="${g.id}">New code</button></div></div>`;
  return h;
}

function friendsData() {
  const F = {};
  for (const g of D().groups) {
    const me = meOf(g).id;
    const key = m => (m.user_id ? 'u:' + m.user_id : 'n:' + m.name.trim().toLowerCase());
    for (const m of membersOf(g.id)) { if (isMe(m)) continue; const k = key(m); const f = F[k] = F[k] || { key: k, name: m.name, cur: {}, groups: [], in: [] }; f.in.push(g.name); }
    for (const d of pairwise(itemsOf(g.id))) {
      let other, v; if (d.to === me) { other = d.from; v = d.amount; } else if (d.from === me) { other = d.to; v = -d.amount; } else continue;
      const f = F[key(mem(g, other))]; if (!f) continue; f.cur[g.currency] = (f.cur[g.currency] || 0) + v; f.groups.push({ g, id: other, v });
    }
  }
  return Object.values(F);
}
function friendsView() {
  const F = friendsData();
  if (!F.length) return '<div class="card empty"><div class="em">🤝</div><p>Friends show up here once you share a group.</p><button class="btn primary" data-act="sp_newg">Create a group</button></div>';
  const open = F.filter(f => Object.values(f.cur).some(v => v)), done = F.filter(f => !Object.values(f.cur).some(v => v));
  const row = f => { const lines = Object.entries(f.cur).filter(([, v]) => v).map(([c, v]) => (v > 0 ? `<span class="pos">owes you ${cm(v, c)}</span>` : `<span class="neg">you owe ${cm(-v, c)}</span>`));
    return `<button class="row" data-act="sp_friend" data-arg="${C.esc(f.key)}">${av(null, { name: f.name }, 38)}<span class="grow"><span class="t1">${C.esc(f.name)}</span><span class="t2">${C.esc([...new Set(f.in)].join(', '))}</span></span><span class="amt" style="font-size:14px">${lines.length ? lines.join('<br>') : '<span class="t2">settled up</span>'}</span></button>`; };
  let h = totalsCard();
  if (open.length) h += `<div class="list-h">Open balances</div><div class="card" style="padding:4px 16px">${open.map(row).join('')}</div>`;
  if (done.length) h += `<div class="list-h">Settled up</div><div class="card" style="padding:4px 16px">${done.map(row).join('')}</div>`;
  return h + '<p class="note">Friend balances count who paid for whom in each group, before "Simplify debts".</p>';
}
/* ---------- history (Activity) ----------
   Read from split_activity, which the database writes on every change and nobody can edit or delete.
   Without Supabase the phone keeps the same history itself. */
const hName = (a, id) => { const g = grp(a.group_id); const m = g && membersOf(g.id).find(x => x.id === id); if (m && isMe(m)) return 'You'; return (a.names && a.names[id]) || (m && m.name) || 'Someone'; };
function hWho(a) {
  if (a.actor && a.actor === SS.me) return 'You';
  if (a.actor_name) return a.actor_name;
  const m = a.actor && D().members.find(x => x.group_id === a.group_id && x.user_id === a.actor);
  return m ? m.name : 'Someone';
}
const hAmt = (a, r) => cm(Number(r.amount), (grp(a.group_id) || {}).currency || 'INR');
const hWhat = (a, r) => (r.kind === 'payment' ? `${hName(a, r.paid_by)} paid ${hName(a, r.to_member)} ${hAmt(a, r)}` : `${r.note ? r.note + ' · ' : ''}${hAmt(a, r)}`);
const hShared = (a, r) => (r.shared_with || []).map(id => hName(a, id)).join(', ');
// What an edit changed, field by field, in words.
function hChanges(a) {
  const b = a.before || {}, n = a.after || {}, out = [];
  if (a.action === 'expense_edited') {
    if (Number(b.amount) !== Number(n.amount)) out.push(['Amount', hAmt(a, b), hAmt(a, n)]);
    if ((b.note || '') !== (n.note || '')) out.push(['Note', b.note || '(none)', n.note || '(none)']);
    if (b.expense_date !== n.expense_date) out.push(['Date', C.dayLabel(b.expense_date), C.dayLabel(n.expense_date)]);
    if (b.paid_by !== n.paid_by) out.push(['Paid by', hName(a, b.paid_by), hName(a, n.paid_by)]);
    if (b.to_member !== n.to_member) out.push(['Paid to', hName(a, b.to_member), hName(a, n.to_member)]);
    if ([...(b.shared_with || [])].sort().join() !== [...(n.shared_with || [])].sort().join()) out.push(['Shared with', hShared(a, b), hShared(a, n)]);
    if ((b.method || '') !== (n.method || '')) out.push(['Method', b.method || '-', n.method || '-']);
  } else if (a.action === 'member_edited') {
    if (b.name !== n.name) out.push(['Name', b.name, n.name]);
    if ((b.upi || '') !== (n.upi || '')) out.push(['UPI', b.upi || '-', n.upi || '-']);
    if (!!b.left_group !== !!n.left_group) out.push(['In the group', b.left_group ? 'no' : 'yes', n.left_group ? 'no' : 'yes']);
  } else if (a.action === 'group_edited') {
    if (b.name !== n.name) out.push(['Name', b.name, n.name]);
    if (b.emoji !== n.emoji) out.push(['Icon', b.emoji, n.emoji]);
    if (!!b.archived !== !!n.archived) out.push(['Archived', b.archived ? 'yes' : 'no', n.archived ? 'yes' : 'no']);
    if (!!b.simplify !== !!n.simplify) out.push(['Simplify debts', b.simplify ? 'on' : 'off', n.simplify ? 'on' : 'off']);
    if (b.join_code !== n.join_code) out.push(['Invite code', 'old code', 'new code']);
  }
  return out;
}
function hLine(a) {
  const who = `<b>${C.esc(hWho(a))}</b>`, r = a.after || a.before || {}, pay = r.kind === 'payment';
  switch (a.action) {
    case 'expense_added': { const back = D().activity.some(o => o.item_id === a.item_id && o.action === 'expense_deleted' && o.id < a.id);
      return { icon: back ? '♻️' : pay ? '💸' : '🧾', text: `${who} ${back ? 'restored' : pay ? 'recorded a payment' : 'added'} <b>${C.esc(hWhat(a, r))}</b>` }; }
    case 'expense_edited': return { icon: '✏️', text: `${who} edited <b>${C.esc(hWhat(a, a.after))}</b>`, sub: hChanges(a).map(([k, o, n]) => `${k}: ${o} → ${n}`).join(' · ') };
    case 'expense_deleted': return { icon: '🗑️', text: `${who} deleted <b>${C.esc(hWhat(a, a.before))}</b>`, del: true };
    case 'member_added': return { icon: '➕', text: `${who} added <b>${C.esc(r.name)}</b>` };
    case 'member_joined': { const n = a.actor && a.actor === SS.me ? 'You' : r.name; return { icon: '👋', text: `<b>${C.esc(n)}</b> joined the group` }; }
    case 'member_left': return { icon: '🚪', text: `<b>${C.esc(a.actor && a.actor === SS.me ? 'You' : r.name)}</b> left the group` };
    case 'member_removed': return { icon: '➖', text: `${who} removed <b>${C.esc(r.name)}</b>`, del: true };
    case 'member_edited': return { icon: '👤', text: `${who} changed <b>${C.esc((a.before || r).name)}</b>`, sub: hChanges(a).map(([k, o, n]) => `${k}: ${o} → ${n}`).join(' · ') };
    case 'group_created': return { icon: '✨', text: `${who} created the group` };
    case 'group_edited': return { icon: '⚙️', text: `${who} changed the group`, sub: hChanges(a).map(([k, o, n]) => `${k}: ${o} → ${n}`).join(' · ') };
    default: return { icon: '•', text: C.esc(a.action) };
  }
}
const myGroupIds = () => new Set(D().groups.map(g => g.id));
function activityView() {
  if (SS.activityMissing) {
    const missing = /does not exist|schema cache|PGRST20[25]|404/i.test(SS.activityError);
    return `<div class="card"><b>${missing ? 'Full history is not switched on yet' : 'Could not load the history'}</b><div class="t2" style="white-space:normal;margin-top:6px">${missing ? 'In Supabase, open SQL Editor and run supabase/004_split_activity.sql once. After that every add, edit and delete is kept here, and nobody can remove it.' : 'The server said:'}</div>${SS.activityError ? `<div class="t2" style="white-space:normal;margin-top:6px;font-family:monospace">${C.esc(SS.activityError)}</div>` : ''}<button class="btn block" data-act="sp_actrefresh" style="margin-top:10px">Try again</button></div>` + legacyActivity();
  }
  const mine = myGroupIds(), groups = D().groups.filter(g => D().activity.some(a => a.group_id === g.id));
  if (V.actg && !mine.has(V.actg)) V.actg = null;
  const list = D().activity.filter(a => mine.has(a.group_id) && (!V.actg || a.group_id === V.actg)).sort((a, b) => ts(b.at) - ts(a.at) || b.id - a.id);
  let h = groups.length > 1 ? `<div class="chips hscroll" style="margin-bottom:12px"><button class="chip${V.actg ? '' : ' on'}" data-act="sp_actg" data-arg="">All groups</button>${groups.map(g => `<button class="chip${V.actg === g.id ? ' on' : ''}" data-act="sp_actg" data-arg="${g.id}">${C.esc(g.emoji || '👥')} ${C.esc(g.name)}</button>`).join('')}</div>` : '';
  if (!list.length) return h + '<div class="card empty"><div class="em">📰</div><p>Everything your groups add, change and delete shows up here.</p></div>';
  let d0 = null, body = '';
  for (const a of list.slice(0, 300)) {
    const day = new Date(ts(a.at)); const dk = C.iso(day);
    if (dk !== d0) { d0 = dk; body += `<div class="dayh"><span>${C.esc(C.dayLabel(dk))}</span></div>`; }
    const L = hLine(a), g = grp(a.group_id);
    body += `<button class="row hrow${L.del ? ' hdel' : ''}" data-act="sp_hist" data-arg="${a.id}" style="align-items:flex-start"><span class="bubble" style="--c:${L.del ? '#ff3b30' : '#0a84ff'}">${L.icon}</span><span class="grow"><span style="display:block;white-space:normal">${L.text}${V.actg ? '' : ` <span class="t2">in ${C.esc(g ? g.name : '')}</span>`}</span>${L.sub ? `<span class="t2" style="display:block;white-space:normal">${C.esc(L.sub)}</span>` : ''}<span class="t2">${C.esc(day.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))} · ${C.esc(ago(ts(a.at)))}</span></span></button>`;
  }
  return h + `<div class="card">${body}</div><p class="note">${SS.local ? 'This history is kept on this phone.' : 'This history is kept by the database: nobody in the group can change or delete it, even after deleting an expense.'}</p>`;
}
// Before the history table exists: what can be worked out from the expenses that still exist.
function legacyActivity() {
  const items = [];
  for (const x of D().expenses) { const g = grp(x.group_id); if (g) items.push({ t: ts(x.updated_at || x.created_at), x, g }); }
  items.sort((a, b) => b.t - a.t);
  if (!items.length) return '';
  return '<div class="card" style="margin-top:12px">' + items.slice(0, 100).map(({ x, g, t }) => `<button class="row" data-act="sp_x" data-arg="${x.id}"><span class="bubble" style="--c:#0a84ff">${x.kind === 'payment' ? '💸' : '🧾'}</span><span class="grow"><span class="t1">${C.esc(x.kind === 'payment' ? `${nm(g, x.paid_by)} paid ${nm(g, x.to_member)}` : x.note || cm(x.amount, g.currency))}</span><span class="t2">${C.esc(g.name)} · ${C.esc(ago(t))}</span></span><span class="amt">${cm(x.amount, g.currency)}</span></button>`).join('') + '</div>';
}
// One history entry, every field before and after; a deleted expense can be put back.
function openHistory(id) {
  const a = D().activity.find(r => String(r.id) === String(id)); if (!a) return;
  const L = hLine(a), g = grp(a.group_id), r = a.before || a.after || {};
  const isExp = a.action.startsWith('expense'), gone = a.action === 'expense_deleted' && !D().expenses.some(x => x.id === a.item_id);
  const field = (k, v) => `<div class="hf"><span class="t2">${k}</span><span>${C.esc(v)}</span></div>`;
  const rowFields = x => !x ? '' : x.kind === 'payment'
    ? field('From', hName(a, x.paid_by)) + field('To', hName(a, x.to_member)) + field('Amount', hAmt(a, x)) + field('Date', C.dayLabel(x.expense_date)) + (x.method ? field('Method', x.method) : '') + (x.note ? field('Note', x.note) : '')
    : field('Amount', hAmt(a, x)) + field('Paid by', hName(a, x.paid_by)) + field('Shared with', hShared(a, x)) + field('Date', C.dayLabel(x.expense_date)) + field('Note', x.note || '(none)');
  const ch = hChanges(a);
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Close</button><h2>History</h2><span class="r"></span></div>
    <div class="card"><div style="white-space:normal">${L.text}</div><div class="t2" style="margin-top:4px">${C.esc(g ? g.name : '')} · ${C.esc(new Date(ts(a.at)).toLocaleString())}</div></div>
    ${ch.length ? `<div class="list-h">What changed</div><div class="card">${ch.map(([k, o, n]) => `<div class="hf"><span class="t2">${C.esc(k)}</span><span><s class="t2">${C.esc(o)}</s> → <b>${C.esc(n)}</b></span></div>`).join('')}</div>` : ''}
    ${isExp && !ch.length ? `<div class="list-h">${a.action === 'expense_deleted' ? 'What was deleted' : 'Details'}</div><div class="card">${rowFields(r)}</div>` : ''}
    ${gone && g ? '<button class="btn primary block" data-do="restore">Restore this expense</button>' : ''}
    ${!gone && isExp && D().expenses.some(x => x.id === a.item_id) ? '<button class="btn block" data-do="open">Open the expense as it is now</button>' : ''}
    <p class="note">${SS.local ? 'Kept on this phone.' : 'Kept by the database. Nobody can edit or remove this entry.'}</p>`,
  { mount(sh, close) { onClick(sh, e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.do === 'restore') { const row = { ...a.before }; SS.write([{ t: 'expenses', op: 'upsert', id: row.id, row }]); C.toast('Expense restored'); close(); }
      else if (b.dataset.do === 'open') { close(); setTimeout(() => splitAct('sp_x', a.item_id), 150); } }); } });
}
function meView() {
  return `<div class="list-h">You</div><div class="card"><label class="fl" style="margin-top:0">Your name in groups</label><input class="field" data-spme="name" value="${C.esc(D().members.some(isMe) ? myName() : '')}" placeholder="${C.esc(C.defaultName() || 'Your name')}" maxlength="40" autocomplete="off">
   <label class="fl">Your UPI ID</label><input class="field" data-spme="upi" value="${C.esc(myUpi())}" placeholder="name@okhdfcbank" autocomplete="off" autocapitalize="off" spellcheck="false"><div class="t2" style="white-space:normal;margin-top:6px">Friends who owe you get a "Pay with UPI" button with the amount filled in. Saved in all your groups.</div></div>
  <div class="list-h">Data</div><div class="card" style="padding:4px 16px">
   <button class="setrow" data-act="sp_csv"><span>📄 Export all groups to CSV</span><span class="chev">›</span></button>
   ${SS.local ? '' : '<button class="setrow" data-act="sp_retry"><span>🔄 Sync now</span><span class="chev">›</span></button>'}</div>
  <p class="note">${SS.local ? 'Local mode: groups stay on this device.' : 'Groups are shared: everyone in a group sees the same expenses and balances. Only people in a group can see it.'}</p>`;
}

/* ---------- drawer ---------- */
export function openDrawer() {
  if (document.querySelector('.dov')) return;
  const t = SS && SS.loaded ? myTotals() : { owed: {}, owe: {} };
  const sum0 = Object.keys(t.owed).length ? `You're owed ${curList(t.owed)}` : Object.keys(t.owe).length ? `You owe ${curList(t.owe)}` : 'Trips, flatmates, dinners';
  const ov = document.createElement('div'); ov.className = 'dov';
  ov.innerHTML = `<nav class="drawer" aria-label="Main menu"><div class="brand">Expenses</div>
   <button class="ditem ${C.mode() === 'personal' ? 'on' : ''}" data-dr="personal"><span class="bubble" style="--c:#0a84ff">💰</span><span class="grow"><span class="t1">My expenses</span><span class="t2">Spending, budgets, trends</span></span></button>
   <button class="ditem ${C.mode() === 'split' ? 'on' : ''}" data-dr="split"><span class="bubble" style="--c:#30b158">👥</span><span class="grow"><span class="t1">Split with friends</span><span class="t2 ${Object.keys(t.owed).length ? 'pos' : Object.keys(t.owe).length ? 'neg' : ''}">${C.esc(sum0)}</span></span></button>
   <div class="list-h">Quick actions</div>
   <button class="qa" data-dr="addMine"><span>➕</span>Add my expense</button>
   <button class="qa" data-dr="addSplit"><span>🧾</span>Add a shared expense</button>
   <button class="qa" data-dr="settle"><span>🤝</span>Settle up</button>
   <button class="qa" data-dr="newg"><span>👥</span>New group</button>
   <div class="list-h">App</div>
   <button class="qa" data-dr="settings"><span>⚙️</span>Settings</button></nav>`;
  const close = () => { ov.classList.remove('open'); setTimeout(() => ov.remove(), 280); }; ov._close = close;
  ov.addEventListener('click', e => {
    if (e.target === ov) return close();
    const b = e.target.closest('[data-dr]'); if (!b) return; const d = b.dataset.dr; close();
    setTimeout(() => {
      if (d === 'personal' || d === 'settings' || d === 'addMine') C.setMode('personal', d === 'settings' ? 'more' : null);
      else C.setMode('split');
      if (d === 'addMine') C.openPersonalAdd();
      else if (d === 'addSplit') openAdd(null, V.gid);
      else if (d === 'settle') openSettle({ gid: V.gid });
      else if (d === 'newg') openGroupForm(null);
    }, 60);
  });
  document.body.append(ov); requestAnimationFrame(() => requestAnimationFrame(() => ov.classList.add('open')));
}

/* ---------- the quick add sheet: how much, who paid, shared with whom, when ---------- */
function openAdd(x, gid0) {
  if (!SS || !SS.loaded) return C.toast('Still loading your groups');
  const groups = D().groups.filter(g => !g.archived);
  if (!x && !groups.length) { C.toast('Create a group first'); return openGroupForm(null); }
  let g = x ? grp(x.group_id) : (grp(gid0) && !grp(gid0).archived ? grp(gid0) : [...groups].sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)))[0]);
  const people = () => membersOf(g.id).filter(m => !m.left_group || isMe(m) || (x && (x.paid_by === m.id || x.shared_with.includes(m.id))));
  const fresh = () => ({ payer: meOf(g).id, shared: new Set(live(g).map(m => m.id)) });
  const st = x ? { amount: fromCents(x.amount), note: x.note || '', date: x.expense_date, payer: x.paid_by, shared: new Set(x.shared_with) }
    : { amount: '', note: '', date: C.today(), ...fresh() };
  const by = x && membersOf(g.id).find(m => m.user_id && m.user_id === x.created_by);
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${x ? 'Edit expense' : 'Add expense'}</h2><button class="link r" data-do="save">Save</button></div>
    ${x ? `<div class="t2" style="text-align:center">${C.esc(g.name)} · added by ${C.esc(x.created_by === SS.me ? 'you' : by ? by.name : 'someone')} ${C.esc(ago(ts(x.created_at)))}</div>` : groups.length > 1 ? '<div class="chips" id="grps" style="padding-top:2px"></div>' : `<div class="t2" style="text-align:center">${C.esc(g.name)}</div>`}
    <div class="amount" id="amt"></div><div class="err" id="err"></div>
    <div class="flab">Paid by</div><div class="chips" id="payer"></div>
    <div class="flab">Shared with <span id="each" class="muted"></span></div><div class="chips" id="shared"></div>
    <div class="chips" id="dates"></div>
    <input class="field compact" id="note" style="width:100%;margin-top:8px" placeholder="What for? (optional)" maxlength="120" autocomplete="off" value="${C.esc(st.note)}">
    <div class="keypad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map(k => `<button data-k="${k}" aria-label="${k === '⌫' ? 'Delete digit' : k}">${k}</button>`).join('')}</div>
    <div class="actions">${x ? '<button class="btn danger" data-do="del">Delete</button>' : '<button class="btn" data-do="again">Save + next</button>'}<button class="save" data-do="save">Save</button></div>`,
  { mount(sh, close, ov) {
    const pGroups = () => { const el = sh.querySelector('#grps'); if (el) el.innerHTML = groups.map(G => `<button class="chip ${G.id === g.id ? 'on' : ''}" data-g="${G.id}">${C.esc(G.emoji || '👥')} ${C.esc(G.name)}</button>`).join(''); };
    const pAmt = () => { const a = sh.querySelector('#amt'); a.textContent = csym(g.currency) + (st.amount || '0'); a.classList.toggle('empty', !st.amount); pEach(); };
    const pEach = () => { const n = st.shared.size, T = toCents(st.amount); sh.querySelector('#each').textContent = n ? `· ${T ? cm(Math.ceil(T / n), g.currency) + ' each' : n + (n === 1 ? ' person' : ' people')}` : ''; };
    const chip = (m, on, attr) => `<button class="chip pchip ${on ? 'on' : ''}" ${attr}="${m.id}">${av(g, m, 22)}${C.esc(isMe(m) ? 'You' : m.name)}${attr === 'data-sw' && on ? ' ✓' : ''}</button>`;
    const pPeople = () => {
      sh.querySelector('#payer').innerHTML = people().map(m => chip(m, st.payer === m.id, 'data-pay')).join('');
      const all = people().every(m => st.shared.has(m.id));
      sh.querySelector('#shared').innerHTML = `<button class="chip ${all ? 'on' : ''}" data-all="1">Everyone</button>` + people().map(m => chip(m, st.shared.has(m.id), 'data-sw')).join('');
      pEach();
    };
    const pDates = () => { const t = C.today(), y = C.iso(C.addDays(C.parse(t), -1)), other = st.date !== t && st.date !== y;
      sh.querySelector('#dates').innerHTML = `<button class="chip ${st.date === t ? 'on' : ''}" data-d="${t}">Today</button><button class="chip ${st.date === y ? 'on' : ''}" data-d="${y}">Yesterday</button><label class="chip ${other ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg><span>${other ? C.esc(C.sd(C.parse(st.date), { weekday: 'short', day: 'numeric', month: 'short' })) : 'Pick date'}</span><input type="date" id="dpick" value="${st.date}" aria-label="Pick date"></label>`;
      const dp = sh.querySelector('#dpick'); dp.addEventListener('change', () => { if (dp.value) { st.date = dp.value; pDates(); } }); dp.addEventListener('click', () => { try { dp.showPicker && dp.showPicker(); } catch (e) { /* older Safari */ } }); };
    pGroups(); pAmt(); pPeople(); pDates();
    sh.querySelector('#note').addEventListener('input', e => { st.note = e.target.value; });
    const key = k => { let a = st.amount; if (k === '⌫') a = a.slice(0, -1); else if (k === '.') { if (!a.includes('.')) a = (a || '0') + '.'; } else { const [i, d] = a.split('.'); if (d !== undefined) { if (d.length < 2) a += k; } else if (i === '0') a = k; else if (i.length < 9) a += k; } st.amount = a; pAmt(); sh.querySelector('#err').textContent = ''; };
    const submit = again => {
      const T = toCents(st.amount);
      if (!(T > 0)) return shake(sh, 'Enter an amount');
      if (!st.payer || !people().some(m => m.id === st.payer)) return shake(sh, 'Pick who paid');
      const ids = people().map(m => m.id).filter(id => st.shared.has(id));
      if (!ids.length) return shake(sh, 'Pick who it is shared with');
      const id = x ? x.id : SS.uuid(), old = x ? { ...x } : null;
      const row = { group_id: g.id, kind: 'expense', note: st.note.trim(), amount: T, expense_date: st.date, paid_by: st.payer, shared_with: [...ids].sort(), to_member: null, method: '' };
      if (!x) Object.assign(row, { created_by: SS.local ? 'local' : SS.me, created_at: new Date().toISOString() });
      row.updated_at = new Date().toISOString();
      SS.write([{ t: 'expenses', op: 'upsert', id, row }]);
      const me = meOf(g).id, mine = (st.payer === me ? T : 0) - (sharesOf(row)[me] || 0);
      C.toastUndo(x ? 'Expense updated' : `${cm(T, g.currency)} added${mine > 0 ? ` · you lent ${cm(mine, g.currency)}` : mine < 0 ? ` · you owe ${cm(-mine, g.currency)}` : ''}`,
        () => SS.write([old ? { t: 'expenses', op: 'upsert', id, row: old } : { t: 'expenses', op: 'delete', id }]));
      if (again) { st.amount = ''; st.note = ''; sh.querySelector('#note').value = ''; pAmt(); sh.scrollTop = 0; } else close();
    };
    onClick(sh, e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.k) key(b.dataset.k);
      else if (b.dataset.g) { g = grp(b.dataset.g); Object.assign(st, fresh()); pGroups(); pAmt(); pPeople(); }
      else if (b.dataset.pay) { st.payer = b.dataset.pay; pPeople(); }
      else if (b.dataset.all) { const all = people().every(m => st.shared.has(m.id)); st.shared = new Set(all ? [] : people().map(m => m.id)); pPeople(); }
      else if (b.dataset.sw) { const id = b.dataset.sw; if (st.shared.has(id)) st.shared.delete(id); else st.shared.add(id); pPeople(); }
      else if (b.dataset.d) { st.date = b.dataset.d; pDates(); }
      else if (b.dataset.do === 'save') submit(false);
      else if (b.dataset.do === 'again') submit(true);
      else if (b.dataset.do === 'del') { const old = { ...x }; SS.write([{ t: 'expenses', op: 'delete', id: x.id }]); C.toastUndo('Expense deleted', () => SS.write([{ t: 'expenses', op: 'upsert', id: old.id, row: old }])); close(); }
    });
    ov._keypad = k => { if (/^[0-9.]$/.test(k)) key(k); else if (k === 'Backspace') key('⌫'); else if (k === 'Enter') submit(false); };
  } });
}

function openPayment(x) {
  const g = grp(x.group_id);
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Close</button><h2>Payment</h2><span class="r"></span></div>
    <div class="card" style="text-align:center"><div style="display:flex;justify-content:center;align-items:center;gap:10px">${av(g, mem(g, x.paid_by), 44)}<span style="font-size:22px" class="muted">→</span>${av(g, mem(g, x.to_member), 44)}</div><div class="detail-amt" style="margin-top:8px">${cm(x.amount, g.currency)}</div><div>${C.esc(nm(g, x.paid_by))} paid ${C.esc(nm(g, x.to_member))}</div><div class="t2">${C.esc([x.method, C.dayLabel(x.expense_date), x.note].filter(Boolean).join(' · '))}</div></div>
    <button class="btn danger block" data-do="del">Delete payment</button>`,
  { mount(sh, close) { onClick(sh, e => { if (!e.target.closest('[data-do="del"]')) return; const old = { ...x }; SS.write([{ t: 'expenses', op: 'delete', id: x.id }]); C.toastUndo('Payment deleted', () => SS.write([{ t: 'expenses', op: 'upsert', id: old.id, row: old }])); close(); }); } });
}

/* ---------- settle up ---------- */
function openSettle(o) {
  if (!SS || !SS.loaded) return C.toast('Still loading your groups');
  const groups = D().groups.filter(g => !g.archived);
  if (!groups.length) return C.toast('No groups yet');
  let g = grp(o.gid) || null;
  if (!g) { const mine = groups.filter(G => debts(G).some(d => d.from === meOf(G).id || d.to === meOf(G).id)); if (mine.length === 1) g = mine[0]; else if (groups.length === 1) g = groups[0]; }
  if (!g) {
    C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>Settle up in</h2><span class="r"></span></div><div class="card" style="padding:4px 16px">${groups.map(G => groupRow(G, 'sp_pick')).join('')}</div>`,
      { mount(sh, close) { onClick(sh, e => { const b = e.target.closest('[data-act="sp_pick"]'); if (!b) return; e.stopPropagation(); close(); setTimeout(() => openSettle({ gid: b.dataset.arg }), 150); }); } });
    return;
  }
  const me = meOf(g), Dd = debts(g), first = Dd.find(d => d.from === me.id) || Dd.find(d => d.to === me.id) || Dd[0];
  const st = { from: o.from || (first ? first.from : me.id), to: o.to || (first ? first.to : (live(g).find(m => !isMe(m)) || me).id), amount: o.amount ? fromCents(o.amount) : first ? fromCents(first.amount) : '', method: 'UPI', date: C.today(), note: '' };
  const opts = sel => membersOf(g.id).map(m => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${C.esc(isMe(m) ? 'You' : m.name)}</option>`).join('');
  const owed = () => { const d = debts(g).find(d => d.from === st.from && d.to === st.to); return d ? d.amount : 0; };
  C.openSheet(() => { const to = mem(g, st.to), from = mem(g, st.from), ow = owed();
    const upi = st.method === 'UPI' && isMe(from) && g.currency === 'INR';
    return `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>Settle up</h2><button class="link r" data-do="save">Save</button></div>
    <div class="t2" style="text-align:center">${C.esc(g.name)}</div>
    <div class="card" style="text-align:center"><div style="display:flex;justify-content:center;align-items:center;gap:12px">${av(g, from, 46)}<span class="muted" style="font-size:22px">→</span>${av(g, to, 46)}</div>
     <div class="grid2" style="margin-top:10px"><div><label class="fl" style="margin-top:0">Who paid</label><select class="field sel" id="sfrom">${opts(st.from)}</select></div><div><label class="fl" style="margin-top:0">To</label><select class="field sel" id="sto">${opts(st.to)}</select></div></div>
     <label class="fl">Amount (${C.esc(csym(g.currency))})</label><input class="field" id="samt" inputmode="decimal" value="${C.esc(st.amount)}" placeholder="0" autocomplete="off" style="font-size:24px;font-weight:700;text-align:center">
     <div class="t2" style="margin-top:6px;white-space:normal">${st.from === st.to ? '' : ow > 0 ? `${C.esc(nm(g, st.from))} ${isMe(from) ? 'owe' : 'owes'} ${C.esc(nm(g, st.to))} ${cm(ow, g.currency)} in this group` : `${C.esc(nm(g, st.from))} ${isMe(from) ? "don't" : "doesn't"} owe ${C.esc(nm(g, st.to))} anything here.`}</div></div>
    <div class="chips" id="smeth">${SPAY.map(p => `<button class="chip ${st.method === p ? 'on' : ''}" data-pm="${C.esc(p)}">${C.esc(p)}</button>`).join('')}</div>
    <label class="fl">Date</label><input class="field" type="date" id="sdate" value="${st.date}">
    <input class="field" id="snote" placeholder="Note (optional)" maxlength="80" value="${C.esc(st.note)}" autocomplete="off">
    ${upi ? (to.upi ? `<a class="btn block" id="upibtn" style="margin-top:12px;background:#5f259f;color:#fff;text-decoration:none" href="${C.esc(upiLink(to.upi, to.name, toCents(st.amount), g.name))}">Pay ${C.esc(st.amount ? cm(toCents(st.amount), 'INR') : '')} with a UPI app</a><p class="note" style="margin-top:8px">Opens GPay, PhonePe or Paytm. Come back and tap Record payment.</p>` : `<p class="note">${C.esc(to.name)} has no UPI ID saved. They can add it under Split → Me.</p>`) : ''}
    <div class="err"></div><button class="save" style="width:100%;margin-top:14px" data-do="save">Record payment</button>`; },
  { live: true, mount(sh, close, ov) {
    sh.querySelector('#sfrom').addEventListener('change', e => { st.from = e.target.value; ov._paint(); });
    sh.querySelector('#sto').addEventListener('change', e => { st.to = e.target.value; ov._paint(); });
    sh.querySelector('#samt').addEventListener('input', e => { st.amount = e.target.value; const a = sh.querySelector('#upibtn'); if (a) { const to = mem(g, st.to); a.href = upiLink(to.upi, to.name, toCents(st.amount), g.name); a.textContent = `Pay ${st.amount ? cm(toCents(st.amount), 'INR') : ''} with a UPI app`; } });
    sh.querySelector('#sdate').addEventListener('change', e => { st.date = e.target.value || C.today(); });
    sh.querySelector('#snote').addEventListener('input', e => { st.note = e.target.value; });
    onClick(sh, e => { const b = e.target.closest('[data-pm],[data-do]'); if (!b) return;
      if (b.dataset.pm) { st.method = b.dataset.pm; ov._paint(); return; }
      const A = toCents(st.amount);
      if (st.from === st.to) return shake(sh, 'Pick two different people');
      if (!(A > 0)) return shake(sh, 'Enter an amount');
      const id = SS.uuid();
      SS.write([{ t: 'expenses', op: 'upsert', id, row: { group_id: g.id, kind: 'payment', note: st.note.trim(), amount: A, expense_date: st.date, paid_by: st.from, shared_with: [], to_member: st.to, method: st.method, created_by: SS.local ? 'local' : SS.me, created_at: new Date().toISOString(), updated_at: new Date().toISOString() } }]);
      C.toastUndo(`${nm(g, st.from)} paid ${nm(g, st.to)} ${cm(A, g.currency)}`, () => SS.write([{ t: 'expenses', op: 'delete', id }]));
      close();
    });
  } });
}
const upiLink = (pa, pn, cents, tn) => `upi://pay?pa=${encodeURIComponent(pa || '')}&pn=${encodeURIComponent(pn || '')}${cents > 0 ? `&am=${(cents / 100).toFixed(2)}` : ''}&cu=INR&tn=${encodeURIComponent(tn || '')}`;

/* ---------- sharing ---------- */
function openShare(title, text) {
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Close</button><h2>${C.esc(title)}</h2><span class="r"></span></div>
   <div class="sharebox">${C.esc(text)}</div>
   <div class="fbtn"><button class="btn primary" data-do="share">Share</button><button class="btn" data-do="wa">WhatsApp</button><button class="btn" data-do="copy">Copy</button></div>`,
  { mount(sh) { onClick(sh, async e => { const b = e.target.closest('[data-do]'); if (!b) return;
    if (b.dataset.do === 'share' && navigator.share) { try { await navigator.share({ text }); } catch (err) { /* closed */ } }
    else if (b.dataset.do === 'wa' || b.dataset.do === 'share') location.href = 'https://wa.me/?text=' + encodeURIComponent(text);
    else { try { await navigator.clipboard.writeText(text); C.toast('Copied'); } catch (err) { C.toast('Select the text to copy it'); } } }); } });
}
function summaryText(g) {
  const net = netOf(g), cur = g.currency, L = [`${g.emoji || ''} ${g.name}`.trim(), `Total spent: ${cm(spent(g), cur)} (${live(g).length} people)`, '', 'Balances:'];
  for (const m of membersOf(g.id)) { const v = net[m.id] || 0; if (!v && m.left_group) continue; L.push(`• ${isMe(m) ? myName() : m.name}: ${v > 0 ? 'gets back ' + cm(v, cur) : v < 0 ? 'owes ' + cm(-v, cur) : 'settled up'}`); }
  const Dd = debts(g); L.push('', Dd.length ? 'To settle up:' : 'Everyone is settled up 🎉');
  for (const d of Dd) { const to = mem(g, d.to), from = mem(g, d.from); L.push(`• ${isMe(from) ? myName() : from.name} pays ${isMe(to) ? myName() : to.name} ${cm(d.amount, cur)}${to.upi ? ` (UPI ${to.upi})` : ''}`); }
  return L.join('\n');
}
const remindText = (g, from, amount) => `Hi ${mem(g, from).name}! Quick reminder from "${g.name}": you owe me ${cm(amount, g.currency)}.${meOf(g).upi ? ` You can pay by UPI to ${meOf(g).upi}.` : ''} Thanks!`;
const inviteText = (g, name) => `${name ? `Hi ${name}! ` : ''}Join "${g.name}" in our Expenses app so we can split costs:\n${location.origin}/?join=${g.join_code}\nOr enter the code ${code(g)} under ☰ → Split with friends → Join with a code.`;

/* ---------- groups ---------- */
function openGroupForm(g0) {
  if (!SS || !SS.loaded) return C.toast('Still loading your groups');
  const ed = !!g0, hasX = ed && itemsOf(g0.id).length > 0;
  const st = ed ? { name: g0.name, emoji: g0.emoji, currency: g0.currency, simplify: !!g0.simplify, names: [], myName: '' }
    : { name: '', emoji: '🏖️', currency: C.currency(), simplify: true, names: [], myName: myName() };
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${ed ? 'Group settings' : 'New group'}</h2><button class="link r" data-do="save">${ed ? 'Save' : 'Create'}</button></div>
    <div style="display:flex;align-items:center;gap:12px;margin-top:6px"><span class="bubble" style="--c:#0a84ff;width:52px;height:52px;font-size:26px">${C.esc(st.emoji)}</span><input class="field" id="gname" style="margin:0" placeholder="Group name, e.g. Goa trip" maxlength="40" value="${C.esc(st.name)}" autocomplete="off"></div>
    <div class="emojis">${GEMOJI.map(e => `<button class="${e === st.emoji ? 'on' : ''}" data-em="${e}">${e}</button>`).join('')}</div>
    ${ed ? '' : `<label class="fl">Your name</label><input class="field" id="myname" maxlength="40" value="${C.esc(st.myName)}" autocomplete="off">
    <label class="fl">Friends</label><div class="addname"><input class="field" id="pname" placeholder="Friend's name" maxlength="40" autocomplete="off"><button class="btn primary" data-do="addn">Add</button></div><div class="namechips">${st.names.map((n, i) => `<button class="chip" data-rmn="${i}">${C.esc(n)} <b>×</b></button>`).join('')}</div><div class="t2" style="white-space:normal;margin-top:6px">${SS.local ? 'Add the people who share costs with you.' : "They don't need the app now. Send them the invite link later and they pick their name."}</div>`}
    <label class="fl">Currency${hasX ? ' (locked: the group has expenses)' : ''}</label><select class="field sel" id="gcur" ${hasX ? 'disabled' : ''}>${C.CURRENCIES.map(([c, n]) => `<option value="${c}" ${st.currency === c ? 'selected' : ''}>${c} · ${n}</option>`).join('')}</select>
    ${ed ? `<div class="card" style="padding:4px 16px;margin-top:14px"><div class="setrow"><span>Simplify debts<div class="t2">Fewest payments to settle</div></span><label class="switch"><input type="checkbox" id="gsimp" ${st.simplify ? 'checked' : ''}><i></i></label></div></div>
    <div class="fbtn"><button class="btn" data-do="arch">${g0.archived ? 'Unarchive' : 'Archive'}</button>${hasHistory(g0) ? '' : '<button class="btn danger" data-do="delg">Delete group</button>'}</div><p class="note">${hasHistory(g0) ? 'Archive a finished trip to move it out of the list. A group with expenses cannot be deleted, so nobody can wipe its history.' : 'Archive a finished trip to move it out of the list. Delete removes the group for everyone.'}</p>` : ''}
    <div class="err"></div>`,
  { live: true, mount(sh, close, ov) {
    const keep = () => { st.name = sh.querySelector('#gname').value; const n = sh.querySelector('#myname'); if (n) st.myName = n.value; };
    const addn = () => { const i = sh.querySelector('#pname'); const v = i.value.trim(); if (!v) return false; if (st.names.some(n => n.toLowerCase() === v.toLowerCase())) { shake(sh, `${v} is already added`); return false; } keep(); st.names.push(v); ov._paint(); setTimeout(() => { const j = sh.querySelector('#pname'); if (j) j.focus(); }, 0); return true; };
    const pn = sh.querySelector('#pname'); if (pn) pn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addn(); } });
    sh.querySelector('#gcur').addEventListener('change', e => { st.currency = e.target.value; });
    const sp = sh.querySelector('#gsimp'); if (sp) sp.addEventListener('change', e => { st.simplify = e.target.checked; });
    onClick(sh, async e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.em) { keep(); st.emoji = b.dataset.em; ov._paint(); }
      else if (b.dataset.rmn !== undefined) { keep(); st.names.splice(Number(b.dataset.rmn), 1); ov._paint(); }
      else if (b.dataset.do === 'addn') addn();
      else if (b.dataset.do === 'arch') { SS.write([{ t: 'groups', op: 'update', id: g0.id, row: { archived: !g0.archived } }]); C.toast(g0.archived ? 'Group back in the list' : 'Group archived'); close(); }
      else if (b.dataset.do === 'delg') {
        if (hasHistory(g0)) return shake(sh, 'This group has expenses, so it cannot be deleted: its history stays. Archive it instead.');
        if (Object.values(netOf(g0)).some(v => v)) return shake(sh, 'Settle up first: someone still owes money in this group');
        if (!confirm(`Delete "${g0.name}" and all its expenses, for everyone in it?`)) return;
        SS.write([{ t: 'groups', op: 'delete', id: g0.id }]); V.gid = null; C.toast('Group deleted'); close(); C.render();
      } else if (b.dataset.do === 'save') {
        keep(); const name = st.name.trim(); if (!name) return shake(sh, 'Give the group a name');
        if (ed) { SS.write([{ t: 'groups', op: 'update', id: g0.id, row: { name, emoji: st.emoji, currency: hasX ? g0.currency : st.currency, simplify: st.simplify } }]); C.toast('Group saved'); close(); return; }
        const pend = sh.querySelector('#pname'); if (pend && pend.value.trim() && !addn()) return;
        const mn = st.myName.trim(); if (!mn) return shake(sh, 'Enter your name');
        b.disabled = true;
        try {
          const id = await SS.createGroup({ name, emoji: st.emoji, currency: st.currency, myName: mn, others: st.names });
          V.tab = 'groups'; V.gid = id; V.gtab = st.names.length ? 'expenses' : 'people'; close(); C.render();
          C.toast(st.names.length || SS.local ? `${name} created` : `${name} created. Add people or share the invite`);
        } catch (err) { b.disabled = false; shake(sh, explainSplitError(err)); }
      }
    });
  } });
}

function openMember(g, mid) {
  const m = mem(g, mid), net = netOf(g)[mid] || 0, involved = itemsOf(g.id).some(x => x.paid_by === mid || x.to_member === mid || (x.shared_with || []).includes(mid));
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>${isMe(m) ? 'You' : 'Person'}</h2><button class="link r" data-do="save">Save</button></div>
    <div style="display:flex;justify-content:center;margin:8px 0">${av(g, m, 64)}</div>
    <label class="fl">Name</label><input class="field" id="mname" value="${C.esc(m.name)}" maxlength="40" autocomplete="off">
    <label class="fl">UPI ID (optional)</label><input class="field" id="mupi" value="${C.esc(m.upi || '')}" placeholder="name@okaxis" autocomplete="off" autocapitalize="off" spellcheck="false">
    <div class="card" style="margin-top:14px"><b>${balLine(net, g.currency, isMe(m) ? '' : m.name)}</b><div class="t2">${m.user_id ? 'On the app' : 'Not on the app yet'}</div></div>
    ${isMe(m) ? (SS.local ? '' : '<button class="btn danger block" data-do="leave">Leave group</button>')
      : `${m.user_id || SS.local ? '' : `<button class="btn primary block" data-do="inv">Send ${C.esc(m.name)} the invite</button><div style="height:8px"></div>`}${m.user_id && !SS.local ? '' : `<button class="btn danger block" data-do="rm">${m.left_group ? 'Bring back into the group' : 'Remove from group'}</button>`}`}
    <div class="err"></div>`,
  { mount(sh, close) { onClick(sh, async e => { const b = e.target.closest('[data-do]'); if (!b) return; const d = b.dataset.do;
    if (d === 'save') { const n = sh.querySelector('#mname').value.trim(), u = sh.querySelector('#mupi').value.trim();
      if (!n) return shake(sh, 'Enter a name'); if (u && !UPI_RE.test(u)) return shake(sh, 'That does not look like a UPI ID (name@bank)');
      SS.write([{ t: 'members', op: 'update', id: m.id, row: { name: n, upi: u } }]); C.toast('Saved'); close(); }
    else if (d === 'inv') { close(); setTimeout(() => openShare('Invite', inviteText(g, m.name)), 150); }
    else if (d === 'rm') {
      if (m.left_group) { SS.write([{ t: 'members', op: 'update', id: m.id, row: { left_group: false } }]); C.toast(`${m.name} is back`); return close(); }
      if (net) return shake(sh, `${m.name} ${net > 0 ? 'is owed' : 'owes'} ${cm(Math.abs(net), g.currency)}. Settle up first.`);
      SS.write([involved ? { t: 'members', op: 'update', id: m.id, row: { left_group: true } } : { t: 'members', op: 'delete', id: m.id }]); C.toast(`${m.name} removed`); close();
    } else if (d === 'leave') {
      if (net) return shake(sh, `Settle your ${cm(Math.abs(net), g.currency)} first`);
      if (!confirm(`Leave "${g.name}"? You will no longer see it. Your name stays in its history.`)) return;
      try { await SS.rpc('leave_split_group', { p_group: g.id }); V.gid = null; close(); C.render(); C.toast(`You left ${g.name}`); } catch (err) { shake(sh, explainSplitError(err)); }
    } }); } });
}
function openAddPeople(g) {
  const names = [];
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>Add people</h2><button class="link r" data-do="save">Add</button></div>
    <div class="addname"><input class="field" id="pname" placeholder="Friend's name" maxlength="40" autocomplete="off"><button class="btn primary" data-do="addn">＋</button></div>
    <div class="namechips">${names.map((n, i) => `<button class="chip" data-rmn="${i}">${C.esc(n)} <b>×</b></button>`).join('')}</div>
    ${SS.local ? '' : `<div class="card" style="margin-top:14px"><b>Or share the invite</b><div class="t2" style="white-space:normal">People who join with the link add themselves.</div><div class="codebox">${C.esc(code(g))}</div><button class="btn block" data-do="inv">Share invite</button></div>`}<div class="err"></div>`,
  { live: true, mount(sh, close, ov) {
    const addn = () => { const v = sh.querySelector('#pname').value.trim(); if (!v) return false; if ([...names, ...membersOf(g.id).map(m => m.name)].some(n => n.toLowerCase() === v.toLowerCase())) { shake(sh, `${v} is already in the group`); return false; } names.push(v); ov._paint(); setTimeout(() => sh.querySelector('#pname').focus(), 0); return true; };
    sh.querySelector('#pname').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addn(); } });
    onClick(sh, e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.rmn !== undefined) { names.splice(Number(b.dataset.rmn), 1); ov._paint(); }
      else if (b.dataset.do === 'addn') addn();
      else if (b.dataset.do === 'inv') { close(); setTimeout(() => openShare('Invite', inviteText(g)), 150); }
      else if (b.dataset.do === 'save') {
        if (sh.querySelector('#pname').value.trim() && !addn()) return; if (!names.length) return shake(sh, 'Type a name first');
        const t0 = Date.now();
        SS.write(names.map((n, i) => ({ t: 'members', op: 'insert', id: SS.uuid(), row: { group_id: g.id, name: n, user_id: null, upi: '', left_group: false, created_at: new Date(t0 + i).toISOString() } })));
        C.toast(`${names.length} added to ${g.name}`); close();
      } });
  } });
}

/* ---------- join ---------- */
function openJoin(code0) {
  if (SS && SS.local) return C.toast(explainSplitError('needs_cloud'));
  let pv = null, cd = code0 || '';
  C.openSheet(() => `<div class="sheet-h"><button class="link l" data-close>Cancel</button><h2>Join a group</h2><span class="r"></span></div>
   ${!pv ? `<p class="t2" style="white-space:normal;text-align:center">Type the code a friend sent you, like 7K2PA9C1.</p><input class="field" id="jcode" value="${C.esc(cd)}" placeholder="XXXX-XXXX" maxlength="9" autocomplete="off" autocapitalize="characters" style="text-align:center;font-size:22px;letter-spacing:.1em;font-weight:700;text-transform:uppercase"><button class="save" style="width:100%;margin-top:12px" data-do="look">Next</button>`
     : `<div class="card" style="text-align:center"><div style="font-size:40px">${C.esc(pv.emoji || '👥')}</div><b style="font-size:19px">${C.esc(pv.name)}</b></div>
       ${pv.names.length ? `<div class="list-h">Which one is you?</div><div class="card" style="padding:4px 16px">${pv.names.map(n => `<button class="row" data-claim="${n.id}">${av(null, n, 34)}<span class="grow t1">${C.esc(n.name)}</span><span class="linkbtn">This is me</span></button>`).join('')}</div>` : ''}
       <div class="list-h">${pv.names.length ? 'Not in the list?' : 'Your name'}</div><div class="addname"><input class="field" id="jname" value="${C.esc(myName())}" maxlength="40" autocomplete="off"><button class="btn primary" data-do="new">Join</button></div>`}
   <div class="err"></div>`,
  { live: true, mount(sh, close, ov) {
    const ci = sh.querySelector('#jcode'); if (ci) { ci.addEventListener('input', e => { cd = e.target.value; }); if (!code0) setTimeout(() => ci.focus(), 50); }
    // Opened from an invite link: look the code up straight away instead of asking for "Next".
    if (code0 && !pv && !ov._looked) { ov._looked = true; setTimeout(() => { const nb = sh.querySelector('[data-do="look"]'); if (nb) nb.click(); }, 0); }
    const join = async (member, name, b) => { b.disabled = true;
      try { const gid = await SS.rpc('join_split_group', { p_code: cd, p_member: member, p_name: name }); V.tab = 'groups'; V.gid = gid; V.gtab = 'expenses'; close(); C.setMode('split'); C.toast(`Welcome to ${pv.name}`); }
      catch (err) { b.disabled = false; shake(sh, explainSplitError(err)); } };
    onClick(sh, async e => { const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.do === 'look') { const c = cd.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c.length !== 8) return shake(sh, 'Codes have 8 letters and numbers');
        b.disabled = true;
        try { const { data, error } = await C.client().rpc('split_group_preview', { p_code: c }); if (error) throw error; cd = c;
          if (data.already) { await SS.refresh(); V.tab = 'groups'; V.gid = data.id; close(); C.setMode('split'); return C.toast(`You are already in ${data.name}`); }
          pv = data; ov._paint(); }
        catch (err) { b.disabled = false; shake(sh, explainSplitError(err)); } }
      else if (b.dataset.claim) join(b.dataset.claim, null, b);
      else if (b.dataset.do === 'new') { const n = sh.querySelector('#jname').value.trim(); if (!n) return shake(sh, 'Enter your name'); join(null, n, b); }
    });
  } });
}
function handleJoinLink() {
  let c = null; try { c = sessionStorage.getItem('expenses.join'); sessionStorage.removeItem('expenses.join'); } catch (e) { /* private mode */ }
  if (!c) return;
  C.setMode('split'); setTimeout(() => openJoin(c), 300);
}

function openFriend(key) {
  C.openSheet(() => { const f = friendsData().find(f => f.key === key);
    if (!f) return '<div class="sheet-h"><span></span><h2>Friend</h2><button class="link r" data-close>Close</button></div>';
    const lines = f.groups.filter(x => x.v);
    return `<div class="sheet-h"><button class="link l" data-close>Close</button><h2>${C.esc(f.name)}</h2><span class="r"></span></div>
    <div style="display:flex;justify-content:center;margin:6px 0">${av(null, { name: f.name }, 60)}</div>
    <div style="text-align:center;font-weight:700;font-size:18px">${Object.entries(f.cur).filter(([, v]) => v).map(([c, v]) => (v > 0 ? `<div class="pos">${C.esc(f.name)} owes you ${cm(v, c)}</div>` : `<div class="neg">You owe ${C.esc(f.name)} ${cm(-v, c)}</div>`)).join('') || '<div class="muted">All settled up</div>'}</div>
    ${lines.length ? `<div class="list-h">By group</div><div class="card" style="padding:4px 16px">${lines.map(x => `<div class="row"><span class="bubble" style="--c:#0a84ff">${C.esc(x.g.emoji || '👥')}</span><span class="grow"><span class="t1">${C.esc(x.g.name)}</span><span class="t2">${x.v > 0 ? `<span class="pos">owes you ${cm(x.v, x.g.currency)}</span>` : `<span class="neg">you owe ${cm(-x.v, x.g.currency)}</span>`}</span></span>${x.v > 0 ? `<button class="sbtn" data-rem="${x.g.id}|${x.id}|${x.v}">Remind</button>` : ''}<button class="sbtn primary" data-pay="${x.g.id}|${x.v > 0 ? x.id : meOf(x.g).id}|${x.v > 0 ? meOf(x.g).id : x.id}|${Math.abs(x.v)}" style="margin-left:6px">Settle</button></div>`).join('')}</div>` : ''}`; },
  { live: true, mount(sh) { onClick(sh, e => { const b = e.target.closest('[data-rem],[data-pay]'); if (!b) return;
    if (b.dataset.rem) { const [gid, f, v] = b.dataset.rem.split('|'); openShare('Reminder', remindText(grp(gid), f, Number(v))); }
    else { const [gid, f, t, v] = b.dataset.pay.split('|'); openSettle({ gid, from: f, to: t, amount: Number(v) }); } }); } });
}

/* ---------- CSV ---------- */
function csv(gid) {
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['Group', 'Date', 'Type', 'What for', 'Amount', 'Currency', 'Paid by', 'Shared with / to'].map(q).join(',')];
  for (const g of D().groups) { if (gid && g.id !== gid) continue;
    for (const x of sortX(itemsOf(g.id)).reverse()) rows.push([g.name, x.expense_date, x.kind === 'payment' ? 'Payment' : 'Expense', x.note, fromCents(x.amount), g.currency, nm(g, x.paid_by),
      x.kind === 'payment' ? nm(g, x.to_member) : Object.entries(sharesOf(x)).map(([k, v]) => `${nm(g, k)} ${fromCents(v)}`).join('; ')].map(q).join(',')); }
  C.download(`split-${gid ? grp(gid).name.replace(/\W+/g, '-').toLowerCase() : 'all'}-${C.today()}.csv`, rows.join('\n'), 'text/csv'); C.toast('CSV downloaded');
}

/* ---------- events ---------- */
export function splitAct(a, arg) {
  const g = V.gid && SS && grp(V.gid);
  switch (a) {
    case 'sp_tab': if (arg === 'groups' && V.tab === 'groups') V.gid = null; V.tab = arg; C.render(); scrollTo(0, 0); if (arg === 'activity' && !SS.local) SS.refresh(); break;
    case 'sp_group': V.gid = arg; V.gtab = 'expenses'; C.render(); scrollTo(0, 0); break;
    case 'sp_back': V.gid = null; C.render(); scrollTo(0, 0); break;
    case 'sp_gtab': V.gtab = arg; C.render(); break;
    case 'sp_retry': if (SS) { C.render(); SS.refresh().then(ok => { C.render(); if (ok) C.toast('Up to date'); }); } break;
    case 'sp_add': openAdd(null, V.tab === 'groups' ? V.gid : null); break;
    case 'sp_x': { const x = D().expenses.find(e => e.id === arg); if (x) (x.kind === 'payment' ? openPayment : openAdd)(x); break; }
    case 'sp_newg': openGroupForm(null); break;
    case 'sp_gset': if (g) openGroupForm(g); break;
    case 'sp_join': openJoin(); break;
    case 'sp_settle': openSettle({ gid: arg || (V.tab === 'groups' ? V.gid : null) }); break;
    case 'sp_rec': { const [gid, f, t, v] = arg.split('|'); openSettle({ gid, from: f, to: t, amount: Number(v) }); break; }
    case 'sp_remind': { const [gid, f, v] = arg.split('|'); openShare('Reminder', remindText(grp(gid), f, Number(v))); break; }
    case 'sp_share': openShare('Group summary', summaryText(grp(arg))); break;
    case 'sp_member': if (g) openMember(g, arg); break;
    case 'sp_addm': openAddPeople(grp(arg)); break;
    case 'sp_invite': openShare('Invite', inviteText(grp(arg))); break;
    case 'sp_newcode': { const G = grp(arg); if (confirm('Make a new code? The old link stops working.')) { const A = '0123456789ABCDEF'; let c = ''; for (let i = 0; i < 8; i++) c += A[Math.floor(Math.random() * 16)]; SS.write([{ t: 'groups', op: 'update', id: G.id, row: { join_code: c } }]); C.toast('New invite code made'); } break; }
    case 'sp_friend': openFriend(arg); break;
    case 'sp_hist': openHistory(arg); break;
    case 'sp_actg': V.actg = arg || null; C.render(); break;
    case 'sp_actrefresh': SS.refresh(); break;
    case 'sp_showdel': C.store.set('expenses.split.showDeleted', !C.store.get('expenses.split.showDeleted')); C.render(); break;
    case 'sp_ghist': V.actg = arg; V.tab = 'activity'; C.render(); scrollTo(0, 0); if (!SS.local) SS.refresh(); break;
    case 'sp_csv': csv(arg || null); break;
  }
}
// Inputs on the Me tab and the simplify switch.
export function splitChange(el) {
  if (el.dataset.gsimp) { SS.write([{ t: 'groups', op: 'update', id: el.dataset.gsimp, row: { simplify: el.checked } }]); return true; }
  const k = el.dataset.spme; if (!k) return false;
  const v = el.value.trim(), mine = D().members.filter(isMe);
  if (!mine.length) { C.toast('Create or join a group first'); return true; }
  if (k === 'name' && !v) { C.toast('Enter a name'); return true; }
  if (k === 'upi' && v && !UPI_RE.test(v)) { C.toast('That does not look like a UPI ID (name@bank)'); return true; }
  SS.write(mine.map(m => ({ t: 'members', op: 'update', id: m.id, row: k === 'name' ? { name: v } : { upi: v } })));
  C.toast(k === 'name' ? 'Name saved' : 'UPI ID saved');
  return true;
}
