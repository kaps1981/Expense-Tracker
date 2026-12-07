// Sync between the in-memory app state and Supabase.
// The app keeps one state object S and edits it directly. After each change the engine compares S with a
// snapshot of what the server last confirmed and sends only the difference (upserts and deletes). The
// pending difference survives offline use: it is simply recomputed the next time a push succeeds.
// No browser API is used here, so the engine is tested in node with a fake client (test/sync.test.js).

export const TABLES = ['categories', 'recurring', 'expenses'];

// Rows carry the household (whose data it is) and user_id (who created it). Editing another member's row
// keeps its creator.
export function catToRow(c, uid, hid) {
  return { id: c.id, household_id: hid, user_id: c.by || uid, name: c.name, icon: c.icon, color: c.color, sort_order: c.order | 0, archived: !!c.archived };
}
export function rowToCat(r) {
  return { id: r.id, name: r.name, icon: r.icon, color: r.color, order: r.sort_order, archived: !!r.archived, by: r.user_id };
}
export function expToRow(x, uid, hid) {
  return {
    id: x.id, household_id: hid, user_id: x.by || uid, amount: x.amount, category_id: x.catId, expense_date: x.date, note: x.note || '',
    pay: x.pay || '', tags: x.tags || [], recurring_id: x.recurringId || null, sample: !!x.sample,
    created_at: new Date(x.created || Date.now()).toISOString(),
  };
}
export function rowToExp(r) {
  const x = { id: r.id, amount: Number(r.amount), catId: r.category_id, date: r.expense_date, note: r.note || '',
    pay: r.pay || '', tags: r.tags || [], created: Date.parse(r.created_at) || 0, by: r.user_id };
  if (r.recurring_id) x.recurringId = r.recurring_id;
  if (r.sample) x.sample = true;
  return x;
}
export function recToRow(r, uid, hid) {
  return { id: r.id, household_id: hid, user_id: r.by || uid, category_id: r.catId, amount: r.amount, note: r.note || '', freq: r.freq,
    start_date: r.start, pay: r.pay || '', active: !!r.active, count: r.count | 0, gen: r.gen | 0 };
}
export function rowToRec(r) {
  return { id: r.id, catId: r.category_id, amount: Number(r.amount), note: r.note || '', freq: r.freq,
    start: r.start_date, pay: r.pay || '', active: !!r.active, count: r.count | 0, gen: r.gen | 0, by: r.user_id };
}

/** Settings shared by the household. The theme is each person's own and stays on their device. */
export function sharedSettings(settings) { const { theme, ...rest } = settings || {}; return rest; }

const TO_ROW = { categories: catToRow, recurring: recToRow, expenses: expToRow };

/** Rows of every table for state S, keyed by id, each as a stable JSON string. */
export function snapshotOf(S, uid, hid) {
  const snap = {};
  for (const t of TABLES) {
    snap[t] = {};
    for (const item of S[t]) snap[t][item.id] = JSON.stringify(TO_ROW[t](item, uid, hid));
  }
  snap.prefs = JSON.stringify({ settings: sharedSettings(S.settings), budgets: S.budgets });
  return snap;
}

/** What must be sent so the server matches S, given the last confirmed snapshot. */
export function diff(snap, S, uid, hid) {
  const next = snapshotOf(S, uid, hid);
  const ups = {}, dels = {};
  let empty = true;
  for (const t of TABLES) {
    const before = (snap && snap[t]) || {};
    ups[t] = Object.entries(next[t]).filter(([id, j]) => before[id] !== j).map(([, j]) => JSON.parse(j));
    dels[t] = Object.keys(before).filter(id => !(id in next[t]));
    if (ups[t].length || dels[t].length) empty = false;
  }
  const prefs = !snap || snap.prefs !== next.prefs
    ? { household_id: hid, user_id: uid, settings: sharedSettings(S.settings), budgets: S.budgets } : null;
  if (prefs) empty = false;
  return { ups, dels, prefs, next, empty };
}

const chunks = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
const ok = res => { if (res && res.error) throw res.error; return res; };

/** Send a diff. Order respects the foreign keys: parents are written first and deleted last. */
export async function sendDiff(client, d) {
  for (const t of ['categories', 'recurring', 'expenses'])
    for (const part of chunks(d.ups[t], 500)) ok(await client.from(t).upsert(part, { onConflict: 'id' }));
  if (d.prefs) ok(await client.from('preferences').upsert(d.prefs, { onConflict: 'household_id' }));
  for (const t of ['expenses', 'recurring', 'categories'])
    for (const part of chunks(d.dels[t], 200)) ok(await client.from(t).delete().in('id', part));
}

async function fetchAll(client, table, order) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const res = ok(await client.from(table).select('*').order(order).range(from, from + 999));
    rows.push(...res.data);
    if (res.data.length < 1000) return rows;
  }
}

/** Everything the signed-in user has on the server. RLS limits every read to their own rows. */
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Network timeout')), ms))]);

export async function fetchRemote(client, ms = 20000) {
  const [cats, recs, exps, prefs] = await withTimeout(Promise.all([
    fetchAll(client, 'categories', 'id'), fetchAll(client, 'recurring', 'id'), fetchAll(client, 'expenses', 'id'),
    client.from('preferences').select('*').limit(1).then(ok),
  ]), ms);
  return { categories: cats.map(rowToCat), recurring: recs.map(rowToRec), expenses: exps.map(rowToExp),
    prefs: prefs.data[0] || null };
}

/**
 * opts: client, uid, getState(), applyRemote(remote) -> new state, isEmpty(remote), store {get(k), set(k,v), del(k)},
 * onStatus(status, error) with status 'syncing' | 'synced' | 'offline' | 'error'.
 */
export function createSyncEngine(opts) {
  const { client, uid, hid, store } = opts;
  const snapKey = `expenses.snap.${uid}.${hid}`;
  let snap = store.get(snapKey);
  let running = false, again = false, timer = null, version = 0;
  const status = (s, e) => opts.onStatus && opts.onStatus(s, e);
  const saveSnap = () => store.set(snapKey, snap);

  async function push() {
    if (running) { again = true; return false; }
    running = true;
    try {
      do {
        again = false;
        const d = diff(snap, opts.getState(), uid, hid);
        if (d.empty) break;
        status('syncing');
        await sendDiff(client, d);
        snap = d.next; saveSnap();
      } while (again);
      status('synced');
      return true;
    } catch (e) {
      status(isNetwork(e) ? 'offline' : 'error', e);
      return false;
    } finally { running = false; }
  }

  /** Replace local state with the server's, unless the user changed something while it loaded. */
  async function pull() {
    const v = version;
    let remote;
    try { status('syncing'); remote = await fetchRemote(client); }
    catch (e) { status(isNetwork(e) ? 'offline' : 'error', e); return false; }
    if (v !== version) { schedule(0); return false; }
    const S = opts.applyRemote(remote);
    snap = snapshotOf(S, uid, hid); saveSnap();
    status('synced');
    return true;
  }

  async function start() {
    if (snap) {               // this device has synced before: send what was done offline, then refresh
      if (!(await push())) return false;
      return pull();
    }
    let remote;               // first time on this device
    try { status('syncing'); remote = await fetchRemote(client); }
    catch (e) { status(isNetwork(e) ? 'offline' : 'error', e); return false; }
    if (opts.isEmpty(remote)) { snap = {}; saveSnap(); return push(); } // new account: upload the defaults
    const S = opts.applyRemote(remote);
    snap = snapshotOf(S, uid, hid); saveSnap();
    status('synced');
    return true;
  }

  function schedule(ms = 600) {
    version++;
    clearTimeout(timer);
    timer = setTimeout(() => { push(); }, ms);
  }

  async function refresh() { if (!snap) return start(); if (await push()) return pull(); return false; }

  function reset() { clearTimeout(timer); store.del(snapKey); snap = undefined; }

  return { start, push, pull, refresh, schedule, reset, get pending() { return !snap || !diff(snap, opts.getState(), uid, hid).empty; } };
}

export function isNetwork(e) {
  const m = String((e && (e.message || e)) || '');
  return /fetch|network|offline|load failed|timeout/i.test(m);
}
