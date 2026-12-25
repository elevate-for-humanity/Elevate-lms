import test from 'node:test';
import assert from 'node:assert/strict';
import {readActiveRepairInventory,hasActiveRepair,countActiveRepairs,PARIS_ACTIVE_REPAIR_STATUSES} from '../../lib/ai/runtime/active-repair-inventory.mjs';

const row = (i, status='patching') => ({id:`00000000-0000-0000-0000-${String(i).padStart(12,'0')}`,status,updated_at:new Date(1700000000000-i*1000).toISOString()});
function fixture(rows,{cap=100,reply}={}) {
 const requests=[];
 const db={from(table){assert.equal(table,'paris_code_repairs');const q={select(columns,options){this.columns=columns;assert.equal(options.count,'exact');return this;},in(key,values){assert.equal(key,'status');this.states=values;return this;},order(key,options){assert.equal(options.ascending,true);this.orderKey=key;return this;},limit(n){this.n=n;return this;},gt(key,value){assert.equal(key,'id');this.cursor=value;return this;},then(resolve,reject){
  try {requests.push({cursor:this.cursor,limit:this.n,order:this.orderKey});const eligible=rows.filter(r=>this.states.includes(r.status)&&(!this.cursor||r.id>this.cursor)).sort((a,b)=>a.id.localeCompare(b.id));const result={data:eligible.slice(0,Math.min(cap,this.n)),count:eligible.length,error:null};return Promise.resolve(reply?reply(result,requests.length):result).then(resolve,reject);}catch(e){return Promise.reject(e).then(resolve,reject);}
 }};return q;}};
 return {db,requests};
}

test('later active rows are inspected rather than perpetually hidden behind the first ten',async()=>{
 const rows=Array.from({length:14},(_,i)=>row(i+1));const f=fixture(rows);
 const result=await readActiveRepairInventory(f.db);
 assert.equal(result.length,14);assert.equal(result[0].id,row(14).id);
 assert.equal(new Set(result.map(r=>r.id)).size,14);
});
test('immutable keyset scans a second page without skipping or repeating rows',async()=>{
 const f=fixture(Array.from({length:137},(_,i)=>row(i+1)));
 const result=await readActiveRepairInventory(f.db);
 assert.equal(result.length,137);assert.equal(f.requests.length,2);
 assert.equal(f.requests[1].cursor,row(100).id);assert.equal(new Set(result.map(r=>r.id)).size,137);
});
test('short server-capped pages with remaining exact count are not terminal',async()=>{
 const f=fixture(Array.from({length:23},(_,i)=>row(i+1)),{cap:7});
 assert.equal((await readActiveRepairInventory(f.db)).length,23);assert.equal(f.requests.length,4);
});
test('age updates between pages do not change the immutable cursor',async()=>{
 const rows=Array.from({length:103},(_,i)=>row(i+1));
 const f=fixture(rows,{reply:(r,n)=>{if(n===1)rows[0]={...rows[0],updated_at:'2026-12-11T00:00:00Z'};return r;}});
 assert.equal(new Set((await readActiveRepairInventory(f.db)).map(r=>r.id)).size,103);
});
test('non-active rows are excluded and verified empty inventory is allowed',async()=>{
 const f=fixture([row(1,'queued'),row(2,'blocked')]);assert.deepEqual(await readActiveRepairInventory(f.db),[]);assert.equal(await hasActiveRepair(f.db),false);
});
test('late concurrent activity is visible to the independent preclaim read',async()=>{
 const rows=[];const f=fixture(rows);assert.deepEqual(await readActiveRepairInventory(f.db),[]);rows.push(row(1));assert.equal(await hasActiveRepair(f.db),true);
});
for(const [name,reply,pattern] of [
 ['missing count',r=>({...r,count:null}),/INVALID/],
 ['missing data',r=>({...r,data:null}),/INVALID/],
 ['truncated empty page',r=>({...r,data:[],count:1}),/INCOMPLETE/],
 ['duplicate ID',r=>({...r,data:[row(1),row(1)],count:2}),/INVALID/],
 ['foreign status',r=>({...r,data:[row(1,'queued')]}),/INVALID/],
 ['invalid timestamp',r=>({...r,data:[{...row(1),updated_at:'invalid'}]}),/INVALID/],
 ['database failure',r=>({...r,error:Error('database unavailable')}),/database unavailable/]
])test(name+' cannot authorize dispatch',async()=>{await assert.rejects(readActiveRepairInventory(fixture([row(1)],{reply}).db),pattern);});
test('an incomplete bounded scan fails closed instead of returning a partial inventory',async()=>{
 const f=fixture(Array.from({length:21},(_,i)=>row(i+1)),{cap:1});
 await assert.rejects(readActiveRepairInventory(f.db),/SCAN_LIMIT/);assert.equal(f.requests.length,20);
});
test('preclaim read fails closed on missing data, inconsistent count and database error',async()=>{
 for(const reply of [r=>({...r,data:null}),r=>({...r,data:[],count:1}),r=>({...r,error:Error('database unavailable')})])await assert.rejects(hasActiveRepair(fixture([row(1)],{reply}).db));
});
test('the capacity count is the validated inventory length (bounded parallelism)',async()=>{
 assert.equal(await countActiveRepairs(fixture([]).db),0);
 assert.equal(await countActiveRepairs(fixture([row(1),row(2,'deploying'),row(3,'queued')]).db),2);
 assert.equal(await countActiveRepairs(fixture(Array.from({length:137},(_,i)=>row(i+1))).db),137);
 assert.deepEqual(PARIS_ACTIVE_REPAIR_STATUSES,['dispatched','patching','validating','deploying','verifying']);
});
test('the capacity count fails closed on a malformed inventory reply',async()=>{
 for(const reply of [r=>({...r,data:null}),r=>({...r,data:[],count:1}),r=>({...r,error:Error('database unavailable')})])
  await assert.rejects(countActiveRepairs(fixture([row(1)],{reply}).db));
});
