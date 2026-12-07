import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyLearnerHolderReceipt } from './qa-learner-holder-cleanup-receipt.mjs';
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
const db=(users,fail=false)=>({auth:{admin:{async listUsers({page,perPage}){return fail?{error:{message:'unavailable'}}:{data:{users:users.slice((page-1)*perPage,page*perPage),nextPage:users.length>page*perPage?page+1:null}}}}}});
export async function runReceiptRegressions() {
 let count=0;
 const invoke=(x,options={})=>verifyLearnerHolderReceipt({db:db(x.users,options.fail),state:x.state,runId:options.runId||runId});
 {const x=sample();assert.equal((await invoke(x)).length,6);count++}
 {const x=sample();await assert.rejects(()=>invoke(x,{runId:'123'}),/mismatched run/);count++}
 {const x=sample();delete x.state.apprentice;await assert.rejects(()=>invoke(x),/unjournaled/);count++}
 {const x=sample();delete x.state.holderRoster[0].kind;await assert.rejects(()=>invoke(x),/roster kind/);count++}
 {const x=sample();x.state.holderRoster[1].id=x.state.holderRoster[0].id;await assert.rejects(()=>invoke(x),/duplicate/);count++}
 {const x=sample();x.users[3].app_metadata.qa_run_id='123';await assert.rejects(()=>invoke(x),/mismatched Auth/);count++}
 {const x=sample();x.users[4].app_metadata.role='admin';await assert.rejects(()=>invoke(x),/mismatched Auth/);count++}
 {const x=sample();x.users.unshift(...Array.from({length:100},(_,i)=>({email:'other-'+i+'@qa.invalid'})));delete x.state.apprentice;await assert.rejects(()=>invoke(x),/unjournaled/);count++}
 {const x=sample();x.users.push({email:marker+'-admin@qa.invalid'});assert.equal((await invoke(x)).length,6);count++}
 {const x=sample();await assert.rejects(()=>invoke(x,{fail:true}),/verify Auth inventory/);count++}
 {const x=sample();x.users=x.users.map(u=>({...u,deleted_at:'now'}));assert.equal((await invoke(x)).length,6);count++}
 return count;
}
test('all six learner and holder identities require exact-run ownership and complete inventory',async()=>{assert.equal(await runReceiptRegressions(),11)});

test('cleanup scans explicit multi-digit pages despite auth-js 2.89.0 Link parsing', async () => {
  const x = sample();
  const fillers = Array.from({length:1200}, (_,i) => ({id:`other-${i}`,email:`other-${i}@qa.invalid`}));
  const users = [...fillers,...x.users];
  const pages = [];
  const db = {auth:{admin:{async listUsers({page,perPage}) {
    pages.push(page);
    return {data:{users:users.slice((page-1)*perPage,page*perPage),nextPage:users.length>page*perPage?Number(String(page+1)[0]):null,total:users.length}};
  }}}};
  assert.equal((await verifyLearnerHolderReceipt({db,state:x.state,runId})).length,6);
  assert.equal(pages.at(-1),13);
  assert.deepEqual(pages,Array.from({length:13},(_,i)=>i+1));
  delete x.state.apprentice;
  await assert.rejects(()=>verifyLearnerHolderReceipt({db,state:x.state,runId}),/unjournaled/);
});
test('cleanup rejects repeated pages and unrelated malformed pagination', async () => {
  const x=sample();
  const pageUsers=Array.from({length:100},(_,i)=>({id:`other-${i}`}));
  const db={auth:{admin:{async listUsers({page}){return {data:{users:pageUsers,nextPage:page+1}}}}}};
  await assert.rejects(()=>verifyLearnerHolderReceipt({db,state:x.state,runId}),/repeated Auth inventory/);
  db.auth.admin.listUsers=async()=>({data:{users:pageUsers,nextPage:8}});
  await assert.rejects(()=>verifyLearnerHolderReceipt({db,state:x.state,runId}),/invalid Auth pagination/);
  db.auth.admin.listUsers=async()=>({data:{users:[],nextPage:null,total:1200}});
  await assert.rejects(()=>verifyLearnerHolderReceipt({db,state:x.state,runId}),/incomplete Auth inventory/);
});

test('cleanup verifies exact-run identities across an inventory beyond the former 250-page cap', async () => {
  const x = sample();
  // 26,000 unrelated users push the journaled fixtures onto page 261 at
  // the scan's page size of 100. The former inline cap stopped at page
  // 250 and failed cleanup closed even though every identity was valid.
  const fillers = Array.from({length:26000}, (_,i) => ({id:`filler-${i}`,email:`filler-${i}@qa.invalid`}));
  const users = [...fillers,...x.users];
  const pages = [];
  const db = {auth:{admin:{async listUsers({page,perPage}) {
    pages.push(page);
    return {data:{users:users.slice((page-1)*perPage,page*perPage),nextPage:users.length>page*perPage?page+1:null,total:users.length}};
  }}}};
  assert.equal((await verifyLearnerHolderReceipt({db,state:x.state,runId})).length,6);
  assert.equal(pages.at(-1),261);
  // A mismatched identity on the final page still fails closed.
  x.users[0].app_metadata.qa_run_id='someone-else';
  await assert.rejects(()=>verifyLearnerHolderReceipt({db,state:x.state,runId}),/unjournaled or mismatched/);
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


test('a complete retry validates each fixture again after an incomplete scan', async () => {
  const { state, users } = sample();
  let scans = 0;
  const inventory = db(users);
  inventory.auth.admin.listUsers = async () => {
    scans += 1;
    return { data: { users, nextPage: null, total: users.length + (scans === 1 ? 1 : 0) } };
  };
  const entries = await verifyLearnerHolderReceipt({ db: inventory, state, runId });
  assert.equal(entries.length, users.length);
  assert.equal(scans, 2);
});

test('duplicate fixture identities on different pages of a retried scan still fail closed', async () => {
  const { state, users } = sample();
  const pages = [];
  const fullPage = [...users, ...Array.from({ length: 100 - users.length }, (_, i) => ({ id: 'other-' + i }))];
  let scans = 0;
  const inventory = db(users);
  inventory.auth.admin.listUsers = async ({ page }) => {
    pages.push(page);
    if (page === 1) scans += 1;
    if (scans === 1) return { data: { users, nextPage: null, total: users.length + 1 } };
    return { data: { users: page === 1 ? fullPage : [users[0]], nextPage: page === 1 ? 2 : null, total: 101 } };
  };
  await assert.rejects(() => verifyLearnerHolderReceipt({ db: inventory, state, runId }), /mismatched Auth/);
  assert.deepEqual(pages, [1, 1, 2]);
});
