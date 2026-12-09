import test from 'node:test';import assert from 'node:assert';
import { createSplitStore } from '../src/splitStore.js';
test('a write after an empty flush is still sent',async()=>{const sent=[];const m=new Map();
 const q={upsert:async r=>{sent.push(r);return{error:null}},select(){return this},order(){return this},range:async()=>({data:[],error:null})};
 const client={from:()=>q};const SS=createSplitStore({client,uid:'u',store:{get:k=>m.get(k),set:(k,v)=>m.set(k,v),del:k=>m.delete(k)}});
 await SS.flush();SS.write([{t:'expenses',op:'upsert',id:'e1',row:{group_id:'g',amount:5}}]);await SS.flush();
 assert.equal(sent.length,1);assert.equal(SS.pending,0)});

test('without Supabase the phone keeps a history of adds, edits and deletes', async () => {
  const m = new Map();
  const SS = createSplitStore({ client: null, store: { get: k => m.get(k), set: (k, v) => m.set(k, v), del: k => m.delete(k) } });
  const gid = await SS.createGroup({ name: 'Trip', emoji: '', currency: 'INR', myName: 'Me', others: ['Ann'] });
  const me = SS.data.members.find(x => x.user_id === 'local').id;
  const row = { group_id: gid, kind: 'expense', note: 'Taxi', amount: 500, expense_date: '2026-12-01', paid_by: me, shared_with: [me] };
  SS.write([{ t: 'expenses', op: 'upsert', id: 'e1', row }]);
  SS.write([{ t: 'expenses', op: 'upsert', id: 'e1', row: { ...row, amount: 700 } }]);
  SS.write([{ t: 'expenses', op: 'upsert', id: 'e1', row: { ...row, amount: 700 } }]);   // no change: not logged
  SS.write([{ t: 'expenses', op: 'delete', id: 'e1' }]);
  const acts = SS.data.activity.map(a => a.action);
  assert.deepEqual(acts, ['group_created', 'member_joined', 'member_added', 'expense_added', 'expense_edited', 'expense_deleted']);
  const del = SS.data.activity.at(-1);
  assert.equal(del.before.note, 'Taxi'); assert.equal(del.before.amount, 700); assert.equal(del.actor_name, 'Me');
  assert.equal(SS.data.activity[4].before.amount, 500);
});
