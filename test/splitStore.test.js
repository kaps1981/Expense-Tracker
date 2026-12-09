import test from 'node:test';import assert from 'node:assert';
import { createSplitStore } from '../src/splitStore.js';
test('a write after an empty flush is still sent',async()=>{const sent=[];const m=new Map();
 const q={upsert:async r=>{sent.push(r);return{error:null}},select(){return this},order(){return this},range:async()=>({data:[],error:null})};
 const client={from:()=>q};const SS=createSplitStore({client,uid:'u',store:{get:k=>m.get(k),set:(k,v)=>m.set(k,v),del:k=>m.delete(k)}});
 await SS.flush();SS.write([{t:'expenses',op:'upsert',id:'e1',row:{group_id:'g',amount:5}}]);await SS.flush();
 assert.equal(sent.length,1);assert.equal(SS.pending,0)});
