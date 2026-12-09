// Split with friends: the data. Changes show at once on this phone, wait in an outbox when offline,
// and are sent to Supabase in order. A refresh downloads every group you are in (row level security
// limits it to yours) and lays any changes still waiting on top. Without Supabase it keeps data on this device.
import { isNetwork } from './syncEngine.js';

const TABLE = { groups: 'split_groups', members: 'split_members', expenses: 'split_expenses' };
const FIELDS = {
  groups: ['name', 'emoji', 'currency', 'join_code', 'simplify', 'archived'],
  members: ['id', 'group_id', 'name', 'upi', 'left_group'],
  expenses: ['id', 'group_id', 'kind', 'note', 'amount', 'expense_date', 'paid_by', 'shared_with', 'to_member', 'method'],
};
const pick = (row, keys) => Object.fromEntries(keys.filter(k => k in row).map(k => [k, row[k]]));
const empty = () => ({ groups: [], members: [], expenses: [], activity: [] });
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Network timeout')), ms))]);
const ok = res => { if (res && res.error) throw res.error; return res; };
const uuid = () => (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16));

async function fetchAll(client, table, afterId) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = client.from(table).select('*');
    if (afterId != null) q = q.gt('id', afterId);
    const res = ok(await q.order('id').range(from, from + 999));
    rows.push(...res.data);
    if (res.data.length < 1000) return rows;
  }
}

/**
 * ops: { t: 'groups'|'members'|'expenses', op: 'insert'|'update'|'upsert'|'delete', id, row }
 * onChange(): data changed; onStatus(state, error): 'local' | 'syncing' | 'synced' | 'offline' | 'error'.
 */
export function createSplitStore({ client, uid, store, onChange = () => {}, onStatus = () => {} }) {
  const local = !client;
  const me = local ? 'local' : uid;
  const KEY = local ? 'expenses.split.local' : `expenses.split.${uid}`, OUT = KEY + '.out';
  let data = Object.assign(empty(), store.get(KEY) || {});
  let out = store.get(OUT) || [];
  let flushing = null, loaded = local || !!store.get(KEY), state = local ? 'local' : 'syncing', lastErr = null;
  const status = (s, e) => { state = s; lastErr = e || null; onStatus(s, e); };
  const persist = () => { store.set(KEY, data); store.set(OUT, out); };

  function applyOp(d, o) {
    const list = d[o.t], i = list.findIndex(r => r.id === o.id);
    if (o.op === 'delete') { if (i >= 0) list.splice(i, 1); if (o.t === 'groups') { d.members = d.members.filter(m => m.group_id !== o.id); d.expenses = d.expenses.filter(x => x.group_id !== o.id); } return; }
    if (i >= 0) list[i] = { ...list[i], ...o.row, id: o.id };
    else if (o.op !== 'update') list.push({ ...o.row, id: o.id });
  }

  // Without Supabase the phone keeps the history itself, in the same shape the database writes.
  const EXP_ACT = { insert: 'expense_added', upsert: 'expense_added', update: 'expense_edited', delete: 'expense_deleted' };
  function logLocal(action, gid, itemId, before, after) {
    const names = {}; for (const m of data.members) if (m.group_id === gid) names[m.id] = m.name;
    const meRow = data.members.find(m => m.group_id === gid && m.user_id === me);
    const last = data.activity.length ? data.activity[data.activity.length - 1].id : 0;
    data.activity.push({ id: last + 1, group_id: gid, at: new Date().toISOString(), actor: me, actor_name: meRow ? meRow.name : '', action, item_id: itemId, before, after, names });
  }
  function logOp(o) {
    const old = data[o.t].find(r => r.id === o.id);
    const before = old ? { ...old } : null;
    applyOp(data, o);
    const now = data[o.t].find(r => r.id === o.id), after = now ? { ...now } : null;
    if (o.t === 'expenses') {
      const action = o.op === 'delete' ? 'expense_deleted' : before ? 'expense_edited' : EXP_ACT[o.op];
      const strip = r => r && JSON.stringify({ ...r, updated_at: 0 });
      if (action === 'expense_edited' && strip(before) === strip(after)) return;
      if (o.op === 'delete' && !before) return;
      logLocal(action, (after || before).group_id, o.id, before, after);
    } else if (o.t === 'members') {
      const action = o.op === 'delete' ? 'member_removed' : before ? 'member_edited' : 'member_added';
      if (action === 'member_edited' && JSON.stringify(before) === JSON.stringify(after)) return;
      if (before || after) logLocal(action, (after || before).group_id, o.id, before, after);
    } else if (o.t === 'groups' && before && after && JSON.stringify({ ...before, updated_at: 0 }) !== JSON.stringify({ ...after, updated_at: 0 })) {
      logLocal('group_edited', o.id, o.id, before, after);
    }
  }

  function write(ops) {
    for (const o of ops) { if (local) logOp(o); else applyOp(data, o); }
    if (!local) out.push(...ops);
    persist(); onChange();
    if (!local) flush();
  }

  async function send(o) {
    const q = client.from(TABLE[o.t]);
    if (o.op === 'delete') return ok(await q.delete().eq('id', o.id));
    const row = pick(o.row, FIELDS[o.t]);
    if (o.op === 'update') { delete row.id; delete row.group_id; return ok(await q.update(row).eq('id', o.id)); }
    if (o.op === 'insert') return ok(await q.insert({ ...row, id: o.id }));
    return ok(await q.upsert({ ...row, id: o.id }, { onConflict: 'id' }));
  }

  // Send waiting changes one by one. A refused change (not a network problem) is dropped and reported,
  // so one bad row never blocks the rest; the next refresh shows the server's version.
  function flush() {
    if (local) return Promise.resolve(true);
    if (flushing) return flushing;
    // Clear the lock in a .finally attached after the assignment: with nothing to send the body ends
    // synchronously, and a finally inside it would run before `flushing` is set and never clear it.
    const run = (async () => {
      let refused = null, sentAny = false;
      try {
        while (out.length) {
          status('syncing');
          try { await withTimeout(send(out[0]), 20000); sentAny = true; }
          catch (e) { if (isNetwork(e)) { status('offline', e); return false; } refused = e; }
          out.shift(); persist();
        }
        if (refused) { status('error', refused); return false; }
        if (sentAny) pullActivity();
        status('synced'); return true;
      } catch (e) { status('error', e); return false; }
    })();
    flushing = run.finally(() => { flushing = null; });
    return flushing;
  }

  // History rows are only ever added, so after the first download only the newer ones are fetched.
  // If 004_split_activity.sql was not run yet, everything else keeps working and the history says so.
  let activityMissing = false, activityError = '';
  async function pullActivity(full) {
    if (local) return;
    try {
      const last = !full && data.activity.length ? data.activity[data.activity.length - 1].id : null;
      const rows = await withTimeout(fetchAll(client, 'split_activity', last), 20000);
      activityMissing = false; activityError = '';
      if (full) data.activity = rows; else if (rows.length) data.activity = data.activity.concat(rows);
      if (full || rows.length) { persist(); onChange(); }
    } catch (e) { if (!isNetwork(e)) { activityMissing = true; activityError = String((e && (e.message || e.code)) || e); onChange(); } }
  }

  async function refresh() {
    if (local) return true;
    await flush();
    if (out.length) return false;
    status('syncing');
    try {
      const [groups, members, expenses] = await withTimeout(Promise.all(
        [fetchAll(client, TABLE.groups), fetchAll(client, TABLE.members), fetchAll(client, TABLE.expenses)]), 20000);
      const d = { groups, members, expenses: expenses.map(x => ({ ...x, amount: Number(x.amount) })), activity: data.activity || [] };
      for (const o of out) applyOp(d, o);
      data = d; loaded = true; persist(); status('synced'); onChange();
      await pullActivity(!d.activity.length);
      return true;
    } catch (e) { status(isNetwork(e) ? 'offline' : 'error', e); return false; }
  }

  async function rpc(name, args) {
    if (local) throw new Error('needs_cloud');
    const { data: r, error } = await withTimeout(client.rpc(name, args), 20000);
    if (error) throw error;
    await refresh();
    return r;
  }

  // Create a group with you and your friends' names.
  async function createGroup({ name, emoji, currency, myName, others }) {
    if (!local) return rpc('create_split_group', { p_name: name, p_emoji: emoji, p_currency: currency, p_my_name: myName, p_others: others });
    const id = uuid();
    data.groups.push({ id, name, emoji, currency, join_code: '', simplify: true, archived: false, created_by: me, created_at: new Date().toISOString() });
    [[myName, me], ...others.map(n => [n, null])].forEach(([n, u], i) =>
      data.members.push({ id: uuid(), group_id: id, name: n, user_id: u, upi: '', left_group: false, created_at: new Date(Date.now() + i).toISOString() }));
    logLocal('group_created', id, id, null, { ...data.groups[data.groups.length - 1] });
    for (const m of data.members) if (m.group_id === id) logLocal(m.user_id ? 'member_joined' : 'member_added', id, m.id, null, { ...m });
    persist(); onChange(); return id;
  }

  return {
    get data() { return data; }, get loaded() { return loaded; }, get state() { return state; }, get error() { return lastErr; },
    get pending() { return out.length; }, get activityMissing() { return activityMissing; }, get activityError() { return activityError; }, local, me, uuid, write, flush, refresh, rpc, createGroup,
    reset() { store.del(KEY); store.del(OUT); data = empty(); out = []; },
  };
}
