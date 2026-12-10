import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLearnerHolderReceipt, verifyLearnerHolderReceipt } from './qa-learner-holder-cleanup-receipt.mjs';
import { validateQaAuthInventoryPage } from './qa-auth-inventory-pagination.mjs';
const runId='46241296361-1-4',marker='qa-portal-e2e-'+runId;
const kinds=[['learner','learner','student'],['programHolder','program-holder','program_holder'],['holderStudent','holder-student','student'],['apprentice','apprentice','apprentice'],['roster','holder-active-student','student'],['roster','holder-completed-student','student']];
function sample() {
 const state={runId,marker,holderRoster:[]}, users=[];
 kinds.forEach(([key,kind,role],i)=>{
   const fixture={id:'00000000-0000-4000-8000-00000000000'+(i+1),email:marker+'-'+kind+'@qa.invalid',kind};
   if(key==='roster') state.holderRoster.push(fixture); else state[key]=fixture;
   users.push({id:fixture.id,email:fixture.email,app_metadata:{qa_e2e:true,qa_run_id:runId,role}});
 });
 return {state,users};
}
// Targeted-lookup db double: the receipt must verify each journaled fixture
// by id and must never enumerate the Auth inventory.
const db=(users,fail=false)=>({auth:{admin:{
 async getUserById(id){
   if (fail) return {error:{message:'unavailable',status:503}};
   const user=users.find(candidate=>candidate.id===id);
   if (!user) return {error:{message:'User not found',status:404,code:'user_not_found'}};
   return {data:{user}};
 },
 async listUsers(){ throw new Error('receipt must not list the Auth inventory'); },
}}});
export async function runReceiptRegressions() {
 let count=0;
 const invoke=(x,options={})=>verifyLearnerHolderReceipt({db:db(x.users,options.fail),state:x.state,runId:options.runId||runId});
 {const x=sample();assert.equal((await invoke(x)).length,6);count++}
 {const x=sample();await assert.rejects(()=>invoke(x,{runId:'123'}),/mismatched run/);count++}
 // The journal is authoritative: a fixture removed from the journal is not
 // verified (and will not be deleted); its orphaned Auth user is a manual
 // reconciliation item, not a reason to strand the journaled fixtures.
 {const x=sample();delete x.state.apprentice;assert.equal((await invoke(x)).length,5);count++}
 {const x=sample();delete x.state.holderRoster[0].kind;await assert.rejects(()=>invoke(x),/roster kind/);count++}
 {const x=sample();x.state.holderRoster[1].id=x.state.holderRoster[0].id;await assert.rejects(()=>invoke(x),/duplicate/);count++}
 {const x=sample();x.users[3].app_metadata.qa_run_id='123';await assert.rejects(()=>invoke(x),/mismatched Auth/);count++}
 {const x=sample();x.users[4].app_metadata.role='admin';await assert.rejects(()=>invoke(x),/mismatched Auth/);count++}
 // Unrelated inventory size is irrelevant: fillers are never listed.
 {const x=sample();x.users.unshift(...Array.from({length:100},(_,i)=>({id:'filler-'+i,email:'other-'+i+'@qa.invalid'})));delete x.state.apprentice;assert.equal((await invoke(x)).length,5);count++}
 {const x=sample();x.users.push({id:'99999999-9999-4999-8999-999999999999',email:marker+'-admin@qa.invalid'});assert.equal((await invoke(x)).length,6);count++}
 {const x=sample();await assert.rejects(()=>invoke(x,{fail:true}),/could not verify Auth identity/);count++}
 {const x=sample();x.users=x.users.map(u=>({...u,deleted_at:'now'}));assert.equal((await invoke(x)).length,6);count++}
 return count;
}
test('all six learner and holder identities require exact-run ownership via targeted lookups',async()=>{assert.equal(await runReceiptRegressions(),11)});

test('cleanup verifies identities by id without listing the inventory, at any inventory size', async () => {
  const x = sample();
  // 26,000 unrelated users pushed the journaled fixtures to page 261 of
  // the old full-inventory scan — beyond its former 250-page cap, and in
  // production onto a page that returns HTTP 500. Targeted lookups make
  // the inventory size irrelevant: only the six journaled ids are read.
  const fillers = Array.from({length:26000}, (_,i) => ({id:`filler-${i}`,email:`filler-${i}@qa.invalid`}));
  const users = [...fillers,...x.users];
  const lookups = [];
  let listings = 0;
  const inventory = {auth:{admin:{
    async getUserById(id){
      lookups.push(id);
      const user=users.find(candidate=>candidate.id===id);
      if (!user) return {error:{message:'User not found',status:404,code:'user_not_found'}};
      return {data:{user}};
    },
    async listUsers(){ listings += 1; throw new Error('receipt must not list the Auth inventory'); },
  }}};
  assert.equal((await verifyLearnerHolderReceipt({db:inventory,state:x.state,runId})).length,6);
  assert.equal(listings,0);
  assert.deepEqual([...lookups].sort(),[...x.users].map(user=>user.id).sort());
  // A mismatched identity on any journaled fixture still fails closed.
  x.users[0].app_metadata.qa_run_id='someone-else';
  await assert.rejects(()=>verifyLearnerHolderReceipt({db:inventory,state:x.state,runId}),/unjournaled or mismatched/);
});

test('cleanup fails closed when a targeted Auth lookup errors', async () => {
  const x=sample();
  const failing={auth:{admin:{async getUserById(){return {error:{message:'gateway',status:500}}}}}};
  await assert.rejects(()=>verifyLearnerHolderReceipt({db:failing,state:x.state,runId}),/could not verify Auth identity \(learner, status=500\)/);
});

test('absent and soft-deleted identities reconcile with the journal', async () => {
  const x=sample();
  // One fixture already hard-deleted (404), one soft-deleted (metadata
  // redacted): both reconcile, the rest verify normally.
  x.users.splice(2,1);
  x.users[2].deleted_at='2026-12-08T00:00:00.000Z';
  delete x.users[2].app_metadata;
  assert.equal((await verifyLearnerHolderReceipt({db:db(x.users),state:x.state,runId})).length,6);
});

test('an active identity whose email drifted from the journal fails closed', async () => {
  const x=sample();
  x.users[1].email='someone-else@qa.invalid';
  await assert.rejects(()=>verifyLearnerHolderReceipt({db:db(x.users),state:x.state,runId}),/unjournaled or mismatched/);
});

test('journal parsing needs no Auth access and returns the deletion set', () => {
  const x=sample();
  const entries=parseLearnerHolderReceipt({state:x.state,runId});
  assert.equal(entries.length,6);
  assert.deepEqual(entries.map(entry=>entry.fixture.id),x.users.map(user=>user.id));
  assert.throws(()=>parseLearnerHolderReceipt({state:x.state,runId:'123'}),/mismatched run/);
});

test('the shared upstream pagination guard retains complete scans and rejects malformed continuity',()=>{
 const data=(length,nextPage)=>({users:Array.from({length},(_,i)=>({id:'row-'+i})),nextPage});
 for(const [page,hint] of [[1,2],[9,10],[9,1],[19,2],[99,1],[10,null]])
  assert.equal(validateQaAuthInventoryPage(data(100,hint),page,100,new Set()),false);
 assert.equal(validateQaAuthInventoryPage(data(1,1),9,100,new Set()),false,'short page with a next hint still advances');
 assert.equal(validateQaAuthInventoryPage(data(1,null),10,100,new Set()),true);
 for(const [page,hint] of [[1,1],[9,3],[10,999],[9,'1'],[1,0]])
  assert.throws(()=>validateQaAuthInventoryPage(data(100,hint),page,100,new Set()),/invalid Auth pagination/);
 assert.throws(()=>validateQaAuthInventoryPage(data(101,null),1,100,new Set()),/inventory page size/);
});
