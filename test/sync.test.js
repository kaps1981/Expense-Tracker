import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSyncEngine, diff, snapshotOf } from '../src/syncEngine.js';

// A fake Supabase client: one shared "server" with the schema's foreign keys, and an offline switch.
function fakeServer() {
  const db = { categories: new Map(), recurring: new Map(), expenses: new Map(), preferences: new Map() };
  const server = { db, offline: false, calls: 0 };
  const fail = () => ({ error: { message: 'Failed to fetch' } });
  const check = (t, row) => {
    if ((t === 'expenses' || t === 'recurring') && !db.categories.has(row.category_id))
      return { error: { message: `fk ${t}.category_id ${row.category_id}` } };
    return null;
  };
  server.client = {
    from(t) {
      return {
        upsert(rows) {
          server.calls++;
          if (server.offline) return Promise.resolve(fail());
          for (const r of [].concat(rows)) { const e = check(t, r); if (e) return Promise.resolve(e); }
          for (const r of [].concat(rows)) db[t].set(t === 'preferences' ? r.household_id : r.id, structuredClone(r));
          return Promise.resolve({ error: null });
        },
        delete() {
          return { in(_col, ids) {
            server.calls++;
            if (server.offline) return Promise.resolve(fail());
            if (t === 'categories') for (const id of ids)
              for (const tt of ['expenses', 'recurring']) for (const r of db[tt].values())
                if (r.category_id === id) return Promise.resolve({ error: { message: 'fk restrict' } });
            ids.forEach(id => db[t].delete(id));
            return Promise.resolve({ error: null });
          } };
        },
        select() {
          const rows = () => [...db[t].values()].sort((a, b) => String(a.id || a.household_id).localeCompare(String(b.id || b.household_id)));
          const q = {
            order() { return q; },
            range(a, b) { return Promise.resolve(server.offline ? fail() : { data: rows().slice(a, b + 1), error: null }); },
            limit(n) { return Promise.resolve(server.offline ? fail() : { data: rows().slice(0, n), error: null }); },
          };
          return q;
        },
      };
    },
  };
  return server;
}

function memStore() { const m = new Map(); return { get: k => m.get(k) && structuredClone(m.get(k)), set: (k, v) => m.set(k, structuredClone(v)), del: k => m.delete(k) }; }

function newState() {
  return { categories: [{ id: 'c1', name: 'Food', icon: '🍽️', color: '#f00', order: 0, archived: false }],
    expenses: [], recurring: [], budgets: { overall: 0, cats: {} }, settings: { currency: 'INR' } };
}

function device(server, uid = 'u1', initial = newState()) {
  const dev = { S: structuredClone(initial), statuses: [] };
  dev.engine = createSyncEngine({
    client: server.client, uid, hid: 'h1', store: memStore(), getState: () => dev.S,
    applyRemote(r) {
      dev.S = { ...newState(), categories: r.categories, expenses: r.expenses, recurring: r.recurring,
        settings: (r.prefs && r.prefs.settings) || {}, budgets: (r.prefs && r.prefs.budgets) || { overall: 0, cats: {} } };
      return dev.S;
    },
    isEmpty: r => !r.categories.length && !r.expenses.length && !r.prefs,
    onStatus: s => dev.statuses.push(s),
  });
  return dev;
}

const exp = (id, amount, date = '2026-12-01') => ({ id, amount, catId: 'c1', date, note: '', pay: '', tags: [], created: 1 });

test('a new account uploads its starting state', async () => {
  const srv = fakeServer();
  const a = device(srv);
  assert.equal(await a.engine.start(), true);
  assert.equal(srv.db.categories.size, 1);
  assert.equal(srv.db.preferences.size, 1);
});

test('a second device loads the server state instead of uploading its own defaults', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  a.S.expenses.push(exp('e1', 100)); await a.engine.push();
  const b = device(srv, 'u1', { ...newState(), categories: [{ id: 'other', name: 'Food', icon: 'x', color: '#000', order: 0 }] });
  await b.engine.start();
  assert.deepEqual(b.S.categories.map(c => c.id), ['c1']);
  assert.equal(b.S.expenses.length, 1);
  assert.equal(srv.db.categories.has('other'), false);
});

test('only changes are sent: an edit sends one row, a delete removes one row', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  a.S.expenses.push(exp('e1', 100), exp('e2', 50)); await a.engine.push();
  const before = srv.calls;
  a.S.expenses[0].amount = 120; await a.engine.push();
  assert.equal(srv.calls - before, 1);
  assert.equal(srv.db.expenses.get('e1').amount, 120);
  a.S.expenses = a.S.expenses.filter(x => x.id !== 'e2'); await a.engine.push();
  assert.equal(srv.db.expenses.has('e2'), false);
  assert.equal(diff(snapshotOf(a.S, 'u1', 'h1'), a.S, 'u1', 'h1').empty, true);
});

test('changes made offline are sent once the connection is back', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  srv.offline = true;
  a.S.expenses.push(exp('e1', 100));
  assert.equal(await a.engine.push(), false);
  assert.equal(a.statuses.at(-1), 'offline');
  assert.equal(a.engine.pending, true);
  srv.offline = false;
  assert.equal(await a.engine.refresh(), true);
  assert.equal(srv.db.expenses.get('e1').amount, 100);
  assert.equal(a.engine.pending, false);
});

test('a new category and its expense are written in foreign key order, and removed in reverse order', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  a.S.categories.push({ id: 'c2', name: 'Pets', icon: '🐶', color: '#0f0', order: 1 });
  a.S.expenses.push({ ...exp('e1', 10), catId: 'c2' });
  assert.equal(await a.engine.push(), true);
  a.S.categories = a.S.categories.filter(c => c.id !== 'c2');
  a.S.expenses = [];
  assert.equal(await a.engine.push(), true);
  assert.equal(srv.db.categories.has('c2'), false);
});

test('edits from another device arrive on refresh', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  const b = device(srv); await b.engine.start();
  a.S.expenses.push(exp('e1', 70)); a.S.budgets.overall = 5000; await a.engine.push();
  await b.engine.refresh();
  assert.equal(b.S.expenses[0].amount, 70);
  assert.equal(b.S.budgets.overall, 5000);
});

test('more than 1000 rows are read page by page', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  for (let i = 0; i < 2345; i++) a.S.expenses.push(exp('e' + String(i).padStart(5, '0'), i + 1));
  await a.engine.push();
  const b = device(srv); await b.engine.start();
  assert.equal(b.S.expenses.length, 2345);
});

test('a first load that fails offline uploads nothing', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start(); a.S.expenses.push(exp('e1', 1)); await a.engine.push();
  srv.offline = true;
  const b = device(srv, 'u1', { ...newState(), categories: [{ id: 'dup', name: 'Food', icon: 'x', color: '#000', order: 0 }] });
  assert.equal(await b.engine.start(), false);
  srv.offline = false;
  await b.engine.refresh();
  assert.equal(srv.db.categories.has('dup'), false);
  assert.equal(b.S.expenses.length, 1);
});

test('two members of one household share data, and each row keeps who created it', async () => {
  const srv = fakeServer();
  const a = device(srv, 'kapil'); await a.engine.start();
  const b = device(srv, 'partner'); await b.engine.start();
  b.S.expenses.push(exp('e1', 40)); await b.engine.push();
  await a.engine.refresh();
  assert.equal(a.S.expenses[0].by, 'partner');
  a.S.expenses[0].amount = 45; await a.engine.push();
  assert.equal(srv.db.expenses.get('e1').user_id, 'partner');
  assert.equal(srv.db.expenses.get('e1').household_id, 'h1');
  assert.equal(srv.db.expenses.get('e1').amount, 45);
});

test('the theme stays on the device and is not shared', async () => {
  const srv = fakeServer();
  const a = device(srv); await a.engine.start();
  const before = srv.calls;
  a.S.settings.theme = 'dark';
  assert.equal(a.engine.pending, false);
  await a.engine.push();
  assert.equal(srv.calls, before);
  assert.equal(srv.db.preferences.get('h1').settings.theme, undefined);
});
