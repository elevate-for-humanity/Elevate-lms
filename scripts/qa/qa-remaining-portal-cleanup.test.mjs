import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupRemainingPortalFixtures } from './qa-remaining-portal-cleanup.mjs';
function mockDb({rows={},auth={},objects=[],fail=null,sticky=false}={}) {
  const calls=[];
  const db={calls,from(table){
    let op='select',filters=[],single=false,limit=null;
    const builder={select(){return builder},delete(){op='delete';return builder},eq(k,v){filters.push([k,v]);return builder},maybeSingle(){single=true;return builder},limit(n){limit=n;return builder},
      then(resolve,reject){try{calls.push([op,table,filters]);if(fail===`${op}:${table}`)return resolve({error:{message:'injected failure'}});const data=rows[table]||[];const match=r=>filters.every(([k,v])=>r[k]===v);let selected=data.filter(match);if(op==='delete'&&!sticky)rows[table]=data.filter(r=>!match(r));if(limit!==null)selected=selected.slice(0,limit);return resolve({data:single?(selected[0]||null):selected,error:null})}catch(e){reject(e)}}};return builder},
    auth:{admin:{async listUsers({page,perPage}){if(fail==='auth-list')return {error:{message:'injected failure'}};const all=Object.values(auth);return {data:{users:all.slice((page-1)*perPage,page*perPage),nextPage:all.length>page*perPage?page+1:null},error:null}},async getUserById(id){return {data:{user:auth[id]||null},error:null}},async deleteUser(id,soft){calls.push(['auth-delete',id,soft]);if(fail==='auth-delete')return {error:{message:'injected failure'}};if(!sticky&&auth[id])auth[id]={...auth[id],deleted_at:'now'};return {error:null}}}},
    storage:{from(){return {async list(){return {data:objects.map(name=>({name})),error:null}},async remove(paths){calls.push(['storage-delete',paths]);if(fail==='storage-delete')return {error:{message:'injected failure'}};if(!sticky)objects=[];return {error:null}}}}}
  };return db;
}
const runId="123-1-4", id="00000000-0000-4000-8000-000000000001", eid="00000000-0000-4000-8000-000000000002", did="00000000-0000-4000-8000-000000000003";
function sample(kind='employer') {
 const role=kind==='case-manager'?'case_manager':kind,email=`qa-portal-e2e-${runId}-${kind}@qa.invalid`;
 const u={id,kind,role,email}, auth={[id]:{id,email,app_metadata:{qa_e2e:true,qa_run_id:runId,role}}}, rows={profiles:[{id,email,role}]};
 if(kind==='employer'){Object.assign(u,{employerId:eid,documentId:did,objectPath:`${id}/qa/${runId}.pdf`});rows.employers=[{id:eid,owner_user_id:id,email,company_name:`[QA E2E] qa-portal-e2e-${runId}`,notes:`Disposable employer workflow fixture qa-portal-e2e-${runId}`}];rows.documents=[{id:did,user_id:id,owner_id:eid,owner_type:'employer',storage_path:u.objectPath,metadata:{qa_run_id:runId}}];rows.employer_onboarding=[{employer_id:eid}];rows.employer_onboarding_progress=[{employer_id:eid,user_id:id}]}
 if(kind==='case-manager'){u.applicationId=eid;rows.case_managers=[{id,email}];rows.applications=[{id:eid,email:`qa-portal-e2e-${runId}-participant@qa.invalid`}];rows.case_manager_assignments=[{application_id:eid,case_manager_id:id}];rows.platform_events=[{id:did,event_type:'application.submitted',subject_type:'application',subject_id:eid}]}
 return {state:{runId,users:[u]},rows,auth};
}
async function runRegressions() {
 const assert=(v,msg)=>{if(!v)throw Error(msg)};
 const rejects=async(fn,pattern)=>{try{await fn()}catch(e){assert(pattern.test(String(e)),`Unexpected rejection: ${e}`);return}throw Error("Expected rejection")};
 const invoke=(db,state)=>cleanupRemainingPortalFixtures({db,state,runId,isolatedQa:true});
 let count=0;
 {const x=sample(),db=mockDb({...x,objects:[`${runId}.pdf`]});await invoke(db,x.state);await invoke(db,x.state);assert(x.rows.profiles.length===0&&x.rows.employers.length===0&&x.auth[id].deleted_at,'teardown/readback');count++}
 {const x=sample(),db=mockDb(x);await rejects(()=>invoke(db,{...x.state,runId:'999-1-4'}),/mismatched run/);assert(db.calls.length===0,'no writes on stale run');count++}
 {const x=sample();x.auth[id].app_metadata.qa_run_id='999';const db=mockDb(x);await rejects(()=>invoke(db,x.state),/Auth run ownership/);assert(!db.calls.some(c=>c[0]==='delete'),'no write on foreign identity');count++}
 {const x=sample();x.rows.documents[0].metadata.qa_run_id='999';const db=mockDb(x);await rejects(()=>invoke(db,x.state),/document ownership/);assert(!db.calls.some(c=>c[0]==='delete'),'no write on foreign document');count++}
 {const x=sample(),db=mockDb({...x,objects:[`${runId}.pdf`],fail:'storage-delete'});await rejects(()=>invoke(db,x.state),/remove employer fixture object/);assert(!db.calls.some(c=>c[0]==='auth-delete'),'storage failure blocks auth deletion');count++}
 {const x=sample('admin'),db=mockDb({...x,fail:'auth-delete'});await rejects(()=>invoke(db,x.state),/soft-delete Auth/);count++}
 {const x=sample('admin'),db=mockDb({...x,sticky:true});await rejects(()=>invoke(db,x.state),/cleanup incomplete/);count++}
 {const x=sample('case-manager'),db=mockDb(x);await invoke(db,x.state);assert(x.rows.applications.length===0&&x.rows.platform_events.length===0,'case manager dependent cleanup');count++}
 {const x=sample('case-manager');x.rows.case_manager_assignments.push({case_manager_id:id,application_id:did});const db=mockDb(x);await rejects(()=>invoke(db,x.state),/case manager assignment ownership/);assert(!db.calls.some(c=>c[0]==='delete'),'no write on unexpected assignment');count++}

 {const x=sample('admin');const db=mockDb(x);await rejects(()=>invoke(db,{runId,users:[]}),/unjournaled remaining-portal Auth/);assert(!db.calls.some(c=>c[0]==='delete'||c[0]==='auth-delete'),'no writes on incomplete journal');count++}
 {const x=sample('admin');x.auth[id].email='qa-portal-e2e-999-1-4-admin@qa.invalid';x.auth[id].app_metadata.qa_run_id='999-1-4';const db=mockDb(x);await invoke(db,{runId,users:[]});assert(!db.calls.some(c=>c[0]==='delete'||c[0]==='auth-delete'),'other run untouched');count++}
 {const db=mockDb({fail:'auth-list'});await rejects(()=>invoke(db,{runId,users:[]}),/could not verify incomplete Auth receipt/);assert(!db.calls.some(c=>c[0]==='delete'),'inventory read failure blocks cleanup');count++}
 {const x=sample('admin');const fillers=Object.fromEntries(Array.from({length:100},(_,i)=>['other-'+i,{email:'other-'+i+'@qa.invalid'}]));const db=mockDb({...x,auth:{...fillers,...x.auth}});await rejects(()=>invoke(db,{runId,users:[]}),/unjournaled remaining-portal Auth/);assert(!db.calls.some(c=>c[0]==='delete'),'second-page identity detected');count++}
 {const x=sample();x.rows.employers[0].company_name='[QA E2E] Employer workflow';const db=mockDb({...x,objects:[`${runId}.pdf`]});await invoke(db,x.state);assert(x.rows.employers.length===0,'workflow-renamed employer teardown');count++}
 return count;
}
test('remaining portal teardown is run-bound, idempotent, and fails closed on write/readback errors', async()=>{assert.equal(await runRegressions(),14)});

test('remaining-portal cleanup checks multi-digit pages for missing receipts before any delete', async () => {
  const x=sample('admin');
  const fillers=Object.fromEntries(Array.from({length:1200},(_,i)=>[`other-${i}`,{id:`other-${i}`,email:`other-${i}@qa.invalid`}]));
  const db=mockDb({...x,auth:{...fillers,...x.auth}});
  const original=db.auth.admin.listUsers;
  db.auth.admin.listUsers=async params=>{
    const result=await original(params);
    if(result.data?.nextPage != null) result.data.nextPage=Number(String(result.data.nextPage)[0]);
    return result;
  };
  await assert.rejects(()=>cleanupRemainingPortalFixtures({db,state:{runId,users:[]},runId,isolatedQa:true}),/unjournaled remaining-portal Auth/);
  assert.equal(db.calls.some(c=>c[0]==='delete'||c[0]==='auth-delete'),false);

});
test('legitimate employer onboarding name changes retain immutable run ownership for teardown',async()=>{
 const x=sample();x.rows.employers[0].company_name='[QA E2E] Employer workflow';
 const db=mockDb(x);await cleanupRemainingPortalFixtures({db,state:x.state,runId,isolatedQa:true});
 assert.equal(x.rows.employers.length,0);assert.ok(x.auth[id].deleted_at);
});
test('a changed employer run marker or owner still prevents every cleanup delete',async()=>{
 for(const patch of [{notes:'Disposable employer workflow fixture other-run'},{owner_user_id:did}]){
  const x=sample();Object.assign(x.rows.employers[0],patch);const db=mockDb(x);
  await assert.rejects(cleanupRemainingPortalFixtures({db,state:x.state,runId,isolatedQa:true}),/employer ownership/);
  assert.equal(db.calls.some(c=>c[0]==='delete'||c[0]==='auth-delete'),false);
 }
});


for (const fault of ['rejected', 'still active', 'readback failed']) {
  test('preserves the profile if retiring the authenticated fixture is unverified: '+fault, async()=>{
    const x=sample('admin');
    const db=mockDb(x);
    db.auth.admin.deleteUser=async()=>{
      if (fault==='rejected') return {error:{message:'not retired'}};
      if (fault==='readback failed') db.auth.admin.getUserById=async()=>({error:{message:'offline'}});
      return {error:null};
    };
    await assert.rejects(cleanupRemainingPortalFixtures({db,state:x.state,runId,isolatedQa:true}),/Auth/);
    assert.equal(x.rows.profiles.length,1);
    assert(!db.calls.some(([action,table])=>action==='delete'&&table==='profiles'));
  });
}

test('only the matching tombstone or an explicit Auth user-not-found response permits profile retirement',async()=>{
  const {verifyRetiredAuth}=await import('./verify-retired-auth.mjs');
  const check=result=>verifyRetiredAuth({getUserById:async()=>result},id);
  await check({data:{user:{id,deleted_at:'2026-12-13'}}});
  await check({error:{code:'user_not_found',status:404}});
  for(const result of [{},{data:{user:null}},{error:{status:404}},
    {data:{user:{id:eid,deleted_at:'2026-12-13'}}},{data:{user:{id}}}])
    await assert.rejects(check(result),/retirement not verified/);
});
