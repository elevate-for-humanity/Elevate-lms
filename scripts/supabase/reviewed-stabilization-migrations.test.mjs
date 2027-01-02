import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeFile,mkdtemp,mkdir,rm,readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parisCoreClaimDigest,parisExecutionGuardDigest,parisReconcileDigest,parisWorkbookEditDigest,hvacInstructorReadQueryFor,reviewedMigrations,recoveryPrerequisitesQuery,reviewedPending,validateReviewedDryRun,validateReviewedIdentity,validateReviewedSchema,runReviewedMigrations,runReviewedCLI,redactCliDiagnosticText,classifyCliFailure,formatCliFailure,reviewedErrorPattern,hvacInstructorReadQuery } from './reviewed-stabilization-migrations.mjs';
import { invictaExecutionMigrations, invictaCandidateReceiptUpgrade } from './invicta-execution-schema.mjs';
const sha='a'.repeat(40);
const env={GITHUB_REPOSITORY:'elevate-for-humanity/Elevate-lms',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_SHA:sha,
  EXPECTED_MIGRATION_SHA:sha,SUPABASE_PROJECT_REF:'cuxzzpsyufcewtmicszk',GH_TOKEN:'github-test-token',SUPABASE_ACCESS_TOKEN:'management-test-token',SUPABASE_DB_PASSWORD:'database-test-password',APPLY_REVIEWED_MIGRATIONS:'true',MIGRATION_CONFIRM:'APPLY_PRODUCTION'};
const goodState={publication_table:true,save_function:true,publication_rls:true,publication_client_access:false,rpc_client_access:false,rpc_security_invoker:true,revision_actor_required:true,draft_generation_function_match:true,publication_cutover_guard:true,publication_functions_match:true,barber_discrepancy:0};
import { studioReviewMigrations,studioReviewPolicy } from './studio-team-review-schema.mjs';
const goodStudio={private_policy:true,private_view:true,completed_audit_index:true,session_identity:true};
const goodStore={rpc_contracts:true,receipt_access:true,catalog_columns:true,tier_identity:true,program_outbox:true,external_training:true};
const goodPaperwork={learner_document_guard_enabled:true,learner_document_guard_matches:true,learner_document_classifier_matches:true,learner_document_verifier_matches:true};
const canonical=reviewedMigrations.map(({version,name})=>({version,name}));
const parisBaseline=canonical.filter(({version})=>version>='20261204112000'&&version<='20261204115500');
const oldBody='9e3d771f4718d205322dbac28aa2e3d905b7c714c07b3c39a74ecf2730d57b1a';
const newBody='e2c96a54d7e6acebcb3a4ab77943bf814b02bf111f376cc894d4e7eb0128f08f';
const mergeFenceBody='52badd3aa729e5d25590530047101ac514dcc03c2588c673505a6098c96421ae';
const filename=item=>`${item.version}_${item.name}.sql`;
const root=new URL('../..',import.meta.url).pathname;
const goodPolicies=Array.from({length:9},(_,i)=>({table:i===8?'studio_runs':'scope_'+i,enabled:true,forced:false,policies:[]}));
// The production program_external_courses rows behind the reviewed training
// replacements approved by Elizabeth Greene on Dec 14, 2026 (see
// training-replacements.mjs). The release fence evaluates the whole catalog,
// so the default fixture carries the real approved source/target pairs.
const extRow=(id,program_id,is_required,partner_name,external_url,title,cost_cents)=>({id,program_id,is_active:true,is_required,partner_name,external_url,title,description:'',credential_type:'',credential_name:'',enrollment_instructions:null,support_included:'[]',fee_label:'Elevate Guided Support Fee',cost_cents,payer_rule:'always_student',elevate_fee_cents:cost_cents});
const productionCatalog=[
 extRow('13f4c713-5641-4b80-a377-8b919ccb6930','4a14ba63-0a69-4106-a7ee-8e0f132763f5',false,'IBM SkillsBuild / Coursera','https://www.coursera.org/professional-certificates/ibm-cybersecurity-analyst','IBM Cybersecurity Analyst Professional Certificate',39900),
 extRow('3590e901-9764-4f81-bbd7-95fea090c739','05f7256b-75d2-4f5e-9538-0158a3a3e46d',true,'Google / Coursera','https://grow.google/certificates/ai-essentials/','Google AI Essentials',19900),
 extRow('7b00f596-c3c7-46ce-8a87-7a9572a79514','05f7256b-75d2-4f5e-9538-0158a3a3e46d',true,'Google / Coursera','https://grow.google/certificates/it-support/','Google IT Support Certificate',29900),
 extRow('4bcb1fe6-1904-4a47-be77-d26d164b964c','18e2676e-dbb1-4640-9f11-628f1006839e',true,'Google / Coursera','https://grow.google/certificates/ai-essentials/','Google AI Essentials',19900),
 extRow('cdcbaddf-2a14-402d-962e-64519240f8a6','18e2676e-dbb1-4640-9f11-628f1006839e',true,'Google / Coursera','https://grow.google/certificates/cybersecurity/','Google Cybersecurity Certificate',39900),
 extRow('e8e30073-8eeb-4b98-aeb7-a4bc61f9f2a7','18e2676e-dbb1-4640-9f11-628f1006839e',true,'Google / Coursera','https://grow.google/certificates/it-support/','Google IT Support Certificate',29900),
 extRow('ebf09b8d-27bb-4b58-b219-b8c7a221ebf2','18e2676e-dbb1-4640-9f11-628f1006839e',false,'Google / Coursera','https://grow.google/certificates/data-analytics/','Google Data Analytics Certificate',29900),
 extRow('6c099ddf-8c5d-48bd-8e3b-c8e33a7d4411','7dd013ad-701a-4201-b039-1c028d192e74',false,'Google / Coursera','https://grow.google/certificates/data-analytics/','Google Data Analytics Certificate',29900),
 extRow('f2b7771a-44c7-4982-879f-076d5bd0052a','7dd013ad-701a-4201-b039-1c028d192e74',true,'Google / Coursera','https://grow.google/certificates/ai-essentials/','Google AI Essentials',19900),
 extRow('3fbbfae8-96be-4238-bbae-1ad8afec6f06','d6b182cb-6d57-40ef-b741-a87a7beeca28',false,'Google / Coursera','https://grow.google/certificates/ux-design/','Google UX Design Certificate',29900),
 extRow('7013f94f-6c65-4826-b0b0-4b0d3ae5bd4c','3e229391-b10a-4c25-829b-6cb45fd67432',false,'Google / Coursera','https://grow.google/certificates/project-management/','Google Project Management Certificate',29900),
 extRow('785b8d48-a381-4ee1-9850-f4120d3792d7','020c2916-b8c1-4496-8c41-869d8219bf83',false,'Google / Coursera','https://grow.google/certificates/ux-design/','Google UX Design Certificate',29900),
 extRow('b6372328-30c1-4807-a121-24709af211f5','4a14ba63-0a69-4106-a7ee-8e0f132763f5',false,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/b1d4c974-bc30-4f2b-b1fc-4211983504a1','Elevate Cybersecurity Analyst',39900),
 extRow('b2b0409b-cfbc-48eb-8004-7c572318884a','05f7256b-75d2-4f5e-9538-0158a3a3e46d',true,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/6442de2b-f014-45c8-8528-ae99cab63785','Elevate AI Essentials',19900),
 extRow('b76a05a6-79f8-4660-ae89-0070fbb96ffa','05f7256b-75d2-4f5e-9538-0158a3a3e46d',true,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/6442de2b-f014-45c8-8528-ae99cab63785','Elevate IT Support Foundations',29900),
 extRow('c42a2bd2-64a0-49b6-ab82-fe3c45cbfd59','18e2676e-dbb1-4640-9f11-628f1006839e',true,'Elevate for Humanity','https://www.elevateforhumanity.org/programs/information-technology','Elevate AI Essentials',19900),
 extRow('a73ef648-b686-457d-ba37-04eefede6cdc','18e2676e-dbb1-4640-9f11-628f1006839e',true,'Elevate for Humanity','https://www.elevateforhumanity.org/programs/information-technology','Elevate Cybersecurity Foundations',39900),
 extRow('2b69c49a-70bf-4586-a73b-dc83064e7806','18e2676e-dbb1-4640-9f11-628f1006839e',true,'Elevate for Humanity','https://www.elevateforhumanity.org/programs/information-technology','Elevate IT Support Foundations',29900),
 extRow('1ada2432-bcf0-47fc-a071-49fc3869f2b4','18e2676e-dbb1-4640-9f11-628f1006839e',false,'Elevate for Humanity','https://www.elevateforhumanity.org/programs/information-technology','Elevate Data Analytics Foundations',29900),
 extRow('e3b96ff6-c306-4d91-8611-624cc7526f5a','7dd013ad-701a-4201-b039-1c028d192e74',false,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/9bf72f3b-45aa-4739-a66d-185d99ec4088','Elevate Data Analytics',29900),
 extRow('400eff9e-ac70-410e-9641-2a6b7d8438ab','7dd013ad-701a-4201-b039-1c028d192e74',true,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/9bf72f3b-45aa-4739-a66d-185d99ec4088','Elevate AI Essentials',19900),
 extRow('87269114-3798-446d-8ce7-ef26747bd532','d6b182cb-6d57-40ef-b741-a87a7beeca28',false,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/13906a84-4f0f-466e-8ddb-4bde12296a77','Elevate UX Design Foundations',29900),
 extRow('5d644ebb-9dfe-435d-ab0b-c3c11015039d','3e229391-b10a-4c25-829b-6cb45fd67432',false,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/9f5c4384-fc51-4131-ad27-f4fa04b9ca82','Elevate Project Management',29900),
 extRow('70fcfe50-4031-4edf-ba57-4835fb9f530d','020c2916-b8c1-4496-8c41-869d8219bf83',false,'Elevate for Humanity','https://lms.elevateforhumanity.org/lms/courses/fd4cca2d-4b25-4be5-a4e4-19fcec3349c0','Elevate UX Design Foundations',29900),
 {id:'existing',partner_name:'Cisco'},
];
function setup({invictaPrereqs=true,invictaReadback=[true,true,true],invictaPredecessor=invictaReadback[0],candidatePredecessor=invictaReadback[1],catalog=productionCatalog,policyAfter=goodPolicies,policyBeforePush=goodPolicies,fencePaused=true,fenceActive=false,parisBefore,parisAfter,failApply=false,initial=[...parisBaseline,{version:'20261126173000',name:'suppress_qa_fixture_alerts'},{version:'2026052600000100',name:'course_embeddings'}].sort((a,b)=>a.version.localeCompare(b.version)),paris={functions:true,columns:true,ledger_trigger:true},state=goodState,paperwork=goodPaperwork,store=goodStore,studio=goodStudio,studioPolicyAfter,council=true,cnaCdlWiring=true,qaGuard=true,terminalClaim=true,terminalAfter=true,recovery=true,recoveryPrerequisites=true,orientationPrerequisites=true,workbook=true,hvacInstructor=true,hvacPublication=true,hvacWritten=true,holderMou=true,projection=true,writer=true,coverage=0,badDryRun=false,drift=false,failCI=false,failCLI=false,failClassified=false,strictOrder=false,injectFile=false}={}){
 const commands=[];const phases=[];const dryBatches=[];const applyBatches=[];const installed=[];let historyReads=0;let policyReads=0;let temporary;
 const history=()=>[...initial,...installed].sort((a,b)=>a.version.localeCompare(b.version));
 const request=async(url,options)=>{
  if (url.endsWith('/api/version')) {
    const service=url.includes('lms')?'lms':'marketing';
    return Response.json({service,commitSha:sha,revision:'elevate-'+service+'-migration-00002',holderMouWriter:writer?'service-role-mou-receipt-v1':null});
  }
  if(url.startsWith('https://api.github.com/')){
   assert.equal(options.headers.Authorization,'Bearer github-test-token');
   if(url.includes('/git/ref/heads/main'))return Response.json({object:{sha}});
   if(url.includes('/ci.yml/runs?'))return Response.json({workflow_runs:[{id:1,name:'CI',path:'.github/workflows/ci.yml',event:'push',status:'completed',conclusion:failCI?'failure':'success',head_sha:sha,head_branch:'main',head_repository:{full_name:env.GITHUB_REPOSITORY}}]});
   if(url.includes('/actions/workflows/paris-')&&url.includes('/runs?'))return Response.json(fenceActive?{total_count:1,workflow_runs:[{id:42}]}:{total_count:0,workflow_runs:[]});
   if(url.includes('/actions/runs/1/jobs?'))return Response.json({jobs:[{name:'CI Required Gate',status:'completed',conclusion:'success'}]});
  }
  assert.equal(options.headers.Authorization,'Bearer management-test-token');
  const query=JSON.parse(options.body).query;
  assert.match(query,/^select /);
  if(query.includes('from public.program_external_courses order by id'))return Response.json(catalog);
  if(query.includes('select version,name')){historyReads++;return Response.json(drift&&historyReads===2?[...history(),{version:'20261129180000',name:'unrelated_change'}]:history());}
  if(query.includes('as reviewed_release_state'))return Response.json([{reviewed_release_state:state}]);
  assert.equal(JSON.parse(options.body).read_only,true);
  if(query.includes('as paris_policy_state')){
   const previous=policyReads++===0?goodPolicies:installed.length?policyAfter:policyBeforePush;
   const added=installed.some(item=>item.version===studioReviewMigrations[0].version);
   const current=added?(studioPolicyAfter??previous).map(row=>row.table==='studio_runs'
     ?{...row,policies:[...row.policies,{name:studioReviewPolicy}]}:row):previous;
   return Response.json([{paris_policy_state:current}]);
  }
  if(query.includes('as studio_review_schema'))return Response.json([{studio_review_schema:studio}]);
  if(query.includes('as paris_merge_fence_preflight'))return Response.json([{paris_merge_fence_preflight:{paused:fencePaused,active_intents:0}}]);
  if(query.includes('as paris_schema_state')){
   assert.notEqual(query.includes(oldBody),query.includes(newBody));
   const phase=query.includes(mergeFenceBody)?'merge-fence':query.includes(newBody)?'checkpoint':'baseline';
   phases.push(phase);
   return Response.json([{paris_schema_state:(phase==='checkpoint'?parisAfter:parisBefore)??paris}]);
  }
  if(query.includes('as invicta_execution_prerequisites_ready'))return Response.json([{invicta_execution_prerequisites_ready:invictaPrereqs}]);
  if(query.includes('as invicta_inspection_predecessor_ready')){
   assert.equal(history().some(item=>item.version==='20261225233000'),false);
   assert.match(query,/57ab8f663f0ab224c9734e8b8ae74423ccfe05db858ea069b85c6b8b40050b07/);
   assert.match(query,/heartbeat_invicta_workspace_inspection_v1\(uuid,uuid\)'\) is null/);
   return Response.json([{invicta_inspection_predecessor_ready:invictaPredecessor}]);
  }
  if(query.includes('as invicta_candidate_predecessor_ready')){
   assert.equal(history().some(item=>item.version===invictaCandidateReceiptUpgrade.version),false);
   assert.match(query,/b2d4357234a209f7c943c5f79a378a0abbf56c5cf12af3e2a3da92ea3b67c40e/);
   return Response.json([{invicta_candidate_predecessor_ready:candidatePredecessor}]);
  }
  for(const [i,key] of ['invicta_inspection_ready','invicta_candidate_ready','invicta_play_requests_ready'].entries()) {
    if(query.includes('as '+key)){
      if(i===0){assert.equal(history().some(item=>item.version==='20261225233000'),true);assert.match(query,/d7b67221b8d0430a1dabdb55c1af7a4c936b868bc5ae592951a0e3fcd54b02a1/);}
      if(i===1){assert.equal(history().some(item=>item.version===invictaCandidateReceiptUpgrade.version),true);assert.match(query,/cc423323d541c6ecec004ca6119cba52d60d1a912211f5082052a6fed16c3e27/);}
      return Response.json([{[key]:invictaReadback[i]}]);
    }
  }
  if(query.includes('as qa_submission_guard_ready'))return Response.json([{qa_submission_guard_ready:qaGuard}]);
  if(query.includes('as cna_cdl_wiring_ready'))return Response.json([{cna_cdl_wiring_ready:cnaCdlWiring}]);
  if(query.includes('as terminal_claim_ready')) {
   const allowsOld = query.includes('cf6df926394718e48e921b80a26765bd1e453af04eff32aa78e3583953698a8f');
   return Response.json([{terminal_claim_ready:allowsOld ? terminalClaim : terminalAfter}]);
  }
  if(query.includes('as recovery_prerequisites_ready'))return Response.json([{recovery_prerequisites_ready:recoveryPrerequisites}]);
  if(query.includes('as recovery_disposition_ready'))return Response.json([{recovery_disposition_ready:recovery}]);
  if(query.includes('as host_shop_orientation_state'))return Response.json([{host_shop_orientation_state:{table:true,rls:true,function:true,invoker:true,body:true,private_function:true,private_table:true,signature_identity:true,cycle:true,retention:true,writer_locks:true}}]);
  if(query.includes('as icbp_capstone_recovery_ready'))return Response.json([{icbp_capstone_recovery_ready:true}]);
  if(query.includes('as icbp_empty_media_ready'))return Response.json([{icbp_empty_media_ready:true}]);
  if(query.includes('as paris_document_policy_ready'))return Response.json([{paris_document_policy_ready:true}]);
  if(query.includes('as holder_mou_projection_retired'))return Response.json([{holder_mou_projection_retired:projection}]);
  if(query.includes('as holder_mou_receipts_protected'))return Response.json([{holder_mou_receipts_protected:holderMou}]);
  if(query.includes('as orientation_prerequisites_ready'))return Response.json([{orientation_prerequisites_ready:orientationPrerequisites}]);
  if(query.includes('as orientation_scope_ready'))return Response.json([{orientation_scope_ready:true}]);
  if(query.includes('as council_reservation_ready'))return Response.json([{council_reservation_ready:council}]);
  if(query.includes('as hvac_instructor_publication_ready'))return Response.json([{hvac_instructor_publication_ready:hvacPublication}]);
  if(query.includes('as hvac_written_ready'))return Response.json([{hvac_written_ready:hvacWritten}]);
  if(query.includes('as hvac_instructor_read_ready'))return Response.json([{hvac_instructor_read_ready:hvacInstructor}]);
  if(query.includes('as holder_program_course_read_ready'))return Response.json([{holder_program_course_read_ready:true}]);
  if(query.includes('as workbook_self_check_ready'))return Response.json([{workbook_self_check_ready:workbook}]);
  for(const key of ['external_training','program_outbox','rpc_contracts','receipt_access','catalog_columns','tier_identity'])
    if(query.endsWith('as '+key))return Response.json([{[key]:store[key]}]);
  if(query.includes('as learner_paperwork_state'))return Response.json([{learner_paperwork_state:paperwork}]);
  if(query.includes('as enrollment_crm_projection_ready'))return Response.json([{enrollment_crm_projection_ready:state.enrollment_crm_projection_ready ?? true}]);
  if(query.includes('as execution_guard_ready'))return Response.json([{execution_guard_ready:true}]);
  for(const key of ['marketing_shell_ready','shell_lms_real_data_ready','admin_store_shell_ready','phone_mail_studio_shell_ready','ai_lanes_drain_ready','subscriptions_cleaning_ready','tax_workspace_ready'])
    if(query.includes('as '+key))return Response.json([{[key]:true}]);
  if(query.includes('as missing_publication_snapshots'))return Response.json([{missing_publication_snapshots:coverage}]);
  throw Error('Unexpected metadata query');
 };
 const runCLI=async(args)=>{
  commands.push(args);temporary=args[args.indexOf('--workdir')+1];
  if(failCLI)throw Error('REVIEWED_MIGRATION_CLI_FAILED:link');
  if(failClassified&&args[0]==='migration')throw Error('REVIEWED_MIGRATION_CLI_FAILED:migration_fetch:AUTH_FAILED');
  if(args[0]==='migration')for(const item of initial)await writeFile(join(temporary,'supabase','migrations',filename(item)),'-- authoritative applied history fixture\n');
  if(injectFile&&args[0]==='migration')await writeFile(join(temporary,'supabase','migrations','20261129170000_unreviewed.sql'),'select 1;');
  if(args[0]==='db'){
   const files=await readdir(join(temporary,'supabase','migrations'));
   const actual=history();
   const batch=reviewedPending(actual).filter(item=>files.includes(filename(item)));
   assert.deepEqual(files.sort(),[...actual,...batch].map(filename).sort());
   assert.ok(batch.length);
   if(strictOrder&&batch.some(item=>actual.some(row=>row.version>item.version))&&!args.includes('--include-all'))throw Error('Found local migration files to be inserted before the last migration on remote database.');
   if(args.includes('--dry-run')){
    dryBatches.push(batch.map(item=>item.version));
    return batch.map(item=>' • '+filename(item)).join('\n')+(badDryRun?'\n • 20261129180000_unreviewed.sql':'');
   }
   applyBatches.push(batch.map(item=>item.version));
   if(failApply)throw Error('REVIEWED_MIGRATION_CLI_FAILED:db_push_terminated');
   installed.push(...batch.map(({version,name})=>({version,name})));
  }
  return '';
 };
 return {commands,phases,dryBatches,applyBatches,request,runCLI,temporary:()=>temporary,run:(patch={})=>runReviewedMigrations({env:{...env,...patch},root,request,runCLI,readHead:()=>sha,verifySource:async()=>{}})};
}
test('identity requires exact current trusted main, reviewed confirmation and exact Elevate project',()=>{
 validateReviewedIdentity(env,sha);
 for(const patch of [{GITHUB_REF:'refs/heads/repair'},{GITHUB_EVENT_NAME:'pull_request'},{EXPECTED_MIGRATION_SHA:'b'.repeat(40)},{SUPABASE_PROJECT_REF:'other-project'},{MIGRATION_CONFIRM:''},{GH_TOKEN:''}])assert.throws(()=>validateReviewedIdentity({...env,...patch},sha),/REQUIRED/);
 assert.throws(()=>validateReviewedIdentity(env,'b'.repeat(40)),/IDENTITY/);
});
test('identity admits a pinned release behind the tip (release window, Dec 27 ruling); the ancestry proof gates the run',async()=>{
 // GITHUB_SHA is the dispatch-time tip: it differs from the pinned
 // checkout whenever anything landed after dispatch. The pure
 // identity check no longer demands tip equality; the run-level
 // ancestry proof (verifySource) is what gates admission.
 assert.doesNotThrow(()=>validateReviewedIdentity({...env,GITHUB_SHA:'c'.repeat(40)},sha));
 const s=setup();
 await assert.rejects(runReviewedMigrations({env,root,request:s.request,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{throw Error('REVIEWED_MIGRATION_IDENTITY_REQUIRED');}}),/IDENTITY_REQUIRED/);
 assert.equal(s.commands.length,0);
 const ok=setup();const result=await runReviewedMigrations({env:{...env,GITHUB_SHA:'c'.repeat(40)},root,request:ok.request,runCLI:ok.runCLI,readHead:()=>sha,verifySource:async()=>{}});
 assert.ok(result);
});
test('reviewed history and pending subsets follow the database version order across product groups',()=>{
 const versions=canonical.map(item=>item.version);
 assert.deepEqual(versions,[...versions].sort());
 const pending=['20261207070359','20261212080000','20261212180000','20261212190000'];
 const installed=canonical.filter(item=>!pending.includes(item.version));
 assert.deepEqual(reviewedPending(installed).map(item=>item.version),pending);
});
test('only canonical missing versions can be selected and applied history is retained',()=>{
 assert.equal(new Set(canonical.map(item=>item.version)).size,canonical.length);
 assert.deepEqual(reviewedPending(canonical),[]);
 assert.deepEqual(reviewedPending([]),reviewedMigrations);
 assert.throws(()=>reviewedPending([{version:canonical[0].version,name:'different_sql'}]),/COLLISION/);
 assert.throws(()=>reviewedPending([{version:'20261129151952',name:canonical[1].name}]),/NONCANONICAL/);
 assert.throws(()=>reviewedPending([...canonical,canonical[0]]),/HISTORY_INVALID/);
});
test('dry run rejects any unreviewed SQL and missing selected files',()=>{
 validateReviewedDryRun(canonical.map(filename).join('\n'),reviewedMigrations);
 assert.throws(()=>validateReviewedDryRun(canonical.map(filename).join('\n')+'\n20261129180000_extra.sql',reviewedMigrations),/MISMATCH/);
 assert.throws(()=>validateReviewedDryRun(filename(canonical[0]),reviewedMigrations),/MISMATCH/);
 validateReviewedDryRun('Remote database is up to date.',[]);
});
test('schema readback requires actual publication coverage, protected RPC and corrected catalog',()=>{
 validateReviewedSchema(goodState,0);
 for(const patch of [{publication_table:false},{publication_rls:false},{publication_client_access:true},{rpc_client_access:true},{rpc_security_invoker:false},{revision_actor_required:false},{draft_generation_function_match:false},{publication_cutover_guard:false},{publication_functions_match:false},{barber_discrepancy:1}])assert.throws(()=>validateReviewedSchema({...goodState,...patch},0),/READBACK_FAILED/);
 assert.throws(()=>validateReviewedSchema(goodState,1),/READBACK_FAILED/);
});
test('production readback rejects a recorded CRM migration with an inactive projection', async () => {
 const s=setup({initial:canonical,state:{...goodState,enrollment_crm_projection_ready:false}});
 await assert.rejects(s.run(),/ENROLLMENT_CRM_READBACK_FAILED/);
 assert.equal(s.applyBatches.length,0);
});
test('the QA trigger must be active after installation and on an existing ledger', async () => {
  const version = '20261212234131';
  const missing = canonical.filter(item => item.version !== version);
  const fresh = setup({initial: missing, qaGuard: false});
  await assert.rejects(fresh.run(), /QA_GUARD_READBACK_FAILED/);
  assert.deepEqual(fresh.applyBatches, [[version]]);
  const existing = setup({initial: canonical, qaGuard: false});
  await assert.rejects(existing.run(), /QA_GUARD_READBACK_FAILED/);
  assert.deepEqual(existing.commands, []);
});

test('direct psql keeps the probe and ledger atomic and propagates assertion failures', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'admissions-probe-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  const migration = 'supabase/migrations/20261212234131_skip_qa_application_submission.sql';
  await mkdir(join(cwd, 'supabase/migrations'), {recursive: true});
  await writeFile(join(cwd, migration), readFileSync(join(root, migration)));
  const source = readFileSync(join(root, migration), 'utf8').trimEnd();
  await writeFile(join(cwd, 'psql'), `#!/bin/bash
echo invoked >> calls
echo "$@" > args
cat > input
if [[ "$PROBE_RESULT" == "error" ]]; then
  echo "probe assertion failed" >&2
  exit 3
fi
echo "$PROBE_RESULT"
`, {mode: 0o700});
  for (const result of ['installed', 'skipped', 'error']) {
    await writeFile(join(cwd, 'calls'), '');
    const run = spawnSync('bash', [join(root, 'scripts/run-migrations.sh')], {
      cwd, encoding: 'utf8',
      env: {PATH: cwd + ':' + process.env.PATH, DATABASE_URL: 'test', PROBE_RESULT: result},
    });
    assert.equal(run.status, result === 'error' ? 1 : 0, run.stdout + run.stderr);
    assert.equal(readFileSync(join(cwd, 'calls'), 'utf8'), 'invoked\n');
    const args = readFileSync(join(cwd, 'args'), 'utf8');
    assert.match(args, /ON_ERROR_STOP=1 .*--single-transaction/);
    assert.ok(args.includes('source=' + source));
    const input = readFileSync(join(cwd, 'input'), 'utf8');
    assert.match(input, /pg_advisory_xact_lock[\s\S]+from supabase_migrations.schema_migrations[\s\S]+\\if :recorded/);
    assert.match(input, /to_regnamespace\('supabase_migrations'\) is not null as use_supabase/);
    const ledgerBranches = input.split('\\if :use_supabase').slice(1);
    assert.equal(ledgerBranches.length, 3);
    for (const branch of ledgerBranches) {
      const [canonical, legacy] = branch.split('\\endif')[0].split('\\else');
      assert.match(canonical, /supabase_migrations\.schema_migrations/);
      assert.doesNotMatch(canonical, /public\.schema_migrations/);
      assert.match(legacy, /public\.schema_migrations/);
      assert.doesNotMatch(legacy, /supabase_migrations\.schema_migrations/);
    }
    assert.ok(input.includes(source));
    assert.match(input, /insert into supabase_migrations.schema_migrations \(version, name, statements\)/);
    assert.match(input, /values \('20261212234131', 'skip_qa_application_submission', array\[:'source'\]\)/);
    assert.match(input, /insert into public\.schema_migrations \(version, description\)\s+values \('20261212234131_skip_qa_application_submission', 'Applied via run-migrations.sh'\)/);
    assert.match(input, /\\if :verified[\s\S]+as qa_submission_guard_ready[\s\S]+ledger readback failed/);
    assert.equal(run.stdout.includes('✅ Success\n'), result === 'installed');
    assert.equal(run.stdout.includes('Already applied, verified'), result === 'skipped');
    if (result === 'error') assert.match(run.stderr, /probe assertion failed/);
  }
});

test('legacy direct migrations keep their own ledger and transaction control', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'legacy-migration-'));
  t.after(() => rm(cwd, {recursive: true, force: true}));
  await mkdir(join(cwd, 'supabase/migrations'), {recursive: true});
  await writeFile(join(cwd, 'supabase/migrations/001_existing.sql'), 'BEGIN; COMMIT;');
  await writeFile(join(cwd, 'psql'), `#!/bin/bash
echo "$@" >> calls
if [[ "$2" == "-t" ]]; then echo " f"; fi
`, {mode: 0o700});
  const run = spawnSync('bash', [join(root, 'scripts/run-migrations.sh')], {
    cwd, encoding: 'utf8', env: {PATH: cwd + ':' + process.env.PATH, DATABASE_URL: 'test'},
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const calls = readFileSync(join(cwd, 'calls'), 'utf8');
  assert.match(calls, /-f supabase\/migrations\/001_existing.sql/);
  assert.match(calls, /INSERT INTO schema_migrations \(version, description\)/);
  assert.doesNotMatch(calls, /--single-transaction|supabase_migrations|ON_ERROR_STOP|-X/);
});

test('official fetch retains history including legacy long versions and applies only the reviewed canonical files',async()=>{
 const s=setup();const result=await s.run();assert.equal(result.baselineVerified,true);
 assert.equal(result.schemaVerified,false);assert.deepEqual(result.deferredMigrations,['20261207070400']);
 assert.deepEqual(result.migrations,canonical.filter(item=>item.version!=='20261207070400'&&!parisBaseline.some(old=>old.version===item.version)).map(item=>item.version));
 assert.equal(s.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,43);
 assert.deepEqual(s.applyBatches.slice(-40),[
  ['20261206010000','20261213120000','20261214014700','20261214051500','20261214051600','20261214122000','20261214122208','20261220130000','20261220130400','20261220150000','20261223080000','20261223120000','20261224110000','20261224113000','20261224140000','20261224150000','20261224160000','20261224170000','20261225210000','20261225223000','20261225224000','20261225230000','20261226001729','20261226021000','20261226073000','20261226151000','20261226170000','20261226190000','20261226193000','20261227230000','20261228030000','20261228040000','20261228043000','20261228050000','20261228060000','20261228070000','20261228120000','20261228140000','20261228143500','20261228144500','20261228150000','20261228160000','20261228160500','20261228170000','20261228180000','20261228190000','20261228200000','20261228210000','20261228220000','20261229010000','20261229020000','20261229030000','20261229040000','20261229140000','20261229150000','20261229160000','20261229170000','20261229190000','20261229191000','20261229192000','20261229193000','20261229194000','20261229195000','20261229200000','20261229210000','20261229220000','20261230010000','20261230020000','20261230030000','20261230134500','20261231021500','20261231022500','20261231023000','20261231030000','20261231040000','20261231043000','20261231044500','20261231050000','20261231053000','20261231120000','20261231130000','20270101150000','20270102030000','20270103090000','20270103120000','20270103123000','20270103133000','20270103140000','20270103150000'],
  ['20261206054804','20261206054805','20261206054849','20261206055151','20261206212100','20261212180000','20261212190000','20261213090000','20261213093000','20261213094500','20261213113053','20261213115438','20261213125957','20261215030000'],
  ['20261207070359'],
  ['20261207100023'],
  ['20261207112200'],
  studioReviewMigrations.map(item=>item.version),
  ['20261208130000'],
  ['20261208191500','20261208191600'],
  ['20261208140000'],
  ['20261210070000'],
  ['20261209003000'],
  ['20261209010000'],
  ['20261209020000'],
  ['20261209021000'],
  ['20261209030000'],
  ['20261209103811'],
  ['20261210040500'],
  ['20261210040600'],
  ['20261210151333'],
  ['20261210160500'],
  ['20261210172000'],
  ['20261210182500'],
  ['20261210184933'],
  ['20261211123426'],
  ['20261212070000'],
  ['20261212080000'],
  ['20261212234131'],
  ['20261213112000'],
  ['20261216010000'],
  ['20261216010100'],
  ['20261216010200'],
  ['20261216010300'],
  ['20261216010400'],
  ['20261216010500'],
  ['20261216010600'],
  ...invictaExecutionMigrations.map(item=>[item.version]),
  ['20261225233000'],
  [invictaCandidateReceiptUpgrade.version],
 ]);
 assert.ok(s.commands.some(args=>args[0]==='migration'&&args[1]==='fetch'));
 assert.ok(s.commands.some(args=>args[0]==='db'&&args.includes('--include-all')));
 assert.ok(s.commands.some(args=>args[0]==='db'&&!args.includes('--include-all')));
 assert.ok(s.commands.every(args=>!args.includes('repair')));
 assert.throws(()=>readFileSync(join(s.temporary(),'supabase','config.toml')),/ENOENT/);
});
test('Studio review release validates privacy, both indexes, and every existing PARIS policy',async()=>{
 const versions=studioReviewMigrations.map(item=>item.version);
 const initial=canonical.filter(item=>!versions.includes(item.version));
 const applied=setup({initial});
 assert.equal((await applied.run()).schemaVerified,true);
 assert.deepEqual(applied.applyBatches,[versions]);
 for (const field of Object.keys(goodStudio)) {
  const drifted=setup({initial:canonical,studio:{...goodStudio,[field]:false}});
  await assert.rejects(drifted.run(),/STUDIO_REVIEW_SCHEMA_READBACK_FAILED/);
  assert.deepEqual(drifted.applyBatches,[]);
 }
 const unrelated=goodPolicies.map(row=>row.table==='studio_runs'?{...row,policies:[{name:'unexpected'}]}:row);
 await assert.rejects(setup({initial,studioPolicyAfter:unrelated}).run(),/PARIS_POLICY_READBACK_FAILED/);
});
test('current agreement is required at installation and unrelated later releases can tolerate a rotation',async()=>{
 for (const patch of [{}, {initial:canonical.filter(item=>item.version!=='20261210160500')}]) {
  const s=setup({...patch,hvacPublication:false});
  await assert.rejects(s.run(),/HVAC_INSTRUCTOR_PUBLICATION_FAILED/);
  assert.deepEqual(s.applyBatches,[]);
 }
});
test('later license rotation leaves shared schema checks active and Store releases independent',async()=>{
 const s=setup({initial:canonical,hvacPublication:false});
 assert.equal((await s.run()).schemaVerified,true);
 assert.deepEqual(s.applyBatches,[]);
});
test('missing HVAC written-attempt protections fail release readback even on an installed ledger',async()=>{
 const s=setup({initial:canonical,hvacWritten:false});
 await assert.rejects(s.run(),/HVAC_WRITTEN_READBACK_FAILED/);
 assert.deepEqual(s.applyBatches,[]);
});
test('production readback rejects a stale HVAC license function or missing metadata privileges',async()=>{
 const s=setup({initial:canonical,hvacInstructor:false});
 await assert.rejects(s.run(),/HVAC_INSTRUCTOR_READBACK_FAILED/);
 assert.deepEqual(s.applyBatches,[]);
});
test('HVAC instructor readback pins the Dec-30 workbook-edit-access successor body, not the Dec-29, Dec-28 or Dec-10 bodies',()=>{
 // Migration 20261230134500 superseded can_edit_digital_workbook in
 // production, carrying the Dec-29 body character-identical and
 // adding the course_enrollments enrollment proof for every
 // workbook; its body md5 is the only accepted pin, so the Dec-29
 // body (or any other) still fails.
 assert.match(hvacInstructorReadQuery,/md5\(p\.prosrc\)='31d6bda7e3ab1617a971f9c18309fac9'/);
 assert.doesNotMatch(hvacInstructorReadQuery,/49c88a2b05b3830b10be9116e801477f/);
 assert.doesNotMatch(hvacInstructorReadQuery,/189d44282ae0ffdbf5976a4ce0bc090c/);
 assert.doesNotMatch(hvacInstructorReadQuery,/bca972c7cce687d0dee4e0212e922ac9/);
 assert.match(hvacInstructorReadQuery,/md5\(p\.prosrc\)='cbb6ef6d1969b1bc6dd66498771c82f1'/);
 const successor=reviewedMigrations.find(item=>item.version==='20261228143500');
 assert.deepEqual(successor,{version:'20261228143500',name:'hvac_workbook_course_version_continuity',sha256:'43d8df435bc9ccaef1dd03be44ca61abb5073191d991e4c7c00b3426d665fddd'});
 const wrongDenySuccessor=reviewedMigrations.find(item=>item.version==='20261229191000');
 assert.deepEqual(wrongDenySuccessor,{version:'20261229191000',name:'wrong_deny_hvac_workbook_program_enrollments',sha256:'e82bf270560800a2ddbb1973ab1e6b458641b4560554c22a296eef7003c6d163'});
 const workbookEditAccessSuccessor=reviewedMigrations.find(item=>item.version==='20261230134500');
 assert.deepEqual(workbookEditAccessSuccessor,{version:'20261230134500',name:'workbook_edit_access_course_enrollments',sha256:'5104f28d5df959597e564d99b8f2b874889e6e1e1672efe3a80c0f5f6fd5ddf2'});
});
test('production readback requires the validated workbook constraint and enabled scope trigger',async()=>{
 const s=setup({initial:canonical,workbook:false});
 await assert.rejects(s.run(),/WORKBOOK_SELF_CHECK_READBACK_FAILED/);
 assert.deepEqual(s.applyBatches,[]);
});
test('already-applied canonical history never replays SQL and still requires actual schema readback',async()=>{
 const s=setup({initial:canonical});assert.equal((await s.run()).baselineVerified,true);
 assert.equal(s.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,0);
 const broken=setup({initial:canonical,state:{...goodState,publication_table:false}});
 await assert.rejects(broken.run(),/SCHEMA_READBACK_FAILED/);
});
test('a transient Management API failure is retried instead of failing the release',async()=>{
 const s=setup({initial:canonical});
 let failed=false;
 const flaky=async(url,options)=>{
  if(!failed&&url.includes('/database/query')){failed=true;return new Response('unavailable',{status:503});}
  return s.request(url,options);
 };
 const result=await runReviewedMigrations({env,root,request:flaky,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{}});
 assert.equal(failed,true);
 assert.equal(result.baselineVerified,true);
});
test('a non-retryable Management API failure surfaces without retrying',async()=>{
 const s=setup({initial:canonical});
 let calls=0;
 const failing=async(url,options)=>{
  if(url.includes('/database/query')){calls++;return new Response('bad request',{status:400});}
  return s.request(url,options);
 };
 await assert.rejects(runReviewedMigrations({env,root,request:failing,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{}}),/REVIEWED_MIGRATION_METADATA_HTTP_400/);
 assert.equal(calls,1);
 let caught;
 try { await runReviewedMigrations({env,root,request:failing,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{}}); } catch (error) { caught = error; }
 assert.equal(caught.message,'REVIEWED_MIGRATION_METADATA_HTTP_400');
 assert.match(caught.reviewedStage,/^remote_history__/);
});
test('the stage-tagged failure line still matches the reviewed error pattern',()=>{
 assert.equal(reviewedErrorPattern.test('REVIEWED_MIGRATION_FAILED:verify_ci'),true);
 assert.equal(reviewedErrorPattern.test('REVIEWED_MIGRATION_FAILED:cli_link_fetch'),true);
 assert.equal(reviewedErrorPattern.test('REVIEWED_MIGRATION_FAILED:final_verification'),true);
 assert.equal(reviewedErrorPattern.test('REVIEWED_MIGRATION_FAILED:final_verification__select_version_name_from_supabase_migr'),true);
 assert.equal(reviewedErrorPattern.test('REVIEWED_MIGRATION_FAILED:final_verification__github_ci'),true);
});
test('a Management API response with an unparseable body is retried',async()=>{
 const s=setup({initial:canonical});
 let failed=false;
 const flaky=async(url,options)=>{
  if(!failed&&url.includes('/database/query')){failed=true;return new Response('<html>proxy</html>',{status:200,headers:{'Content-Type':'text/html'}});}
  return s.request(url,options);
 };
 const result=await runReviewedMigrations({env,root,request:flaky,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{}});
 assert.equal(failed,true);
 assert.equal(result.baselineVerified,true);
});
test('production readback requires the installed learner paperwork guard and exact verifier',async()=>{
 for (const field of Object.keys(goodPaperwork)) {
  const s=setup({initial:canonical,paperwork:{...goodPaperwork,[field]:false}});
  await assert.rejects(s.run(),/LEARNER_PAPERWORK_READBACK_FAILED/);
  assert.equal(s.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,0);
 }
});
test('holder MOU migration requires installed receipt policies even when history records the version',async()=>{
 const version='20261207070400';
 const fresh=setup({initial:canonical.filter(item=>item.version!==version)});
 const afterWeb={HOLDER_MOU_PHASE:'after-web',
   HOLDER_MOU_LMS_ROLLBACK_URL:'https://holder-mou-rollback---elevate-lms-xyz.a.run.app',
   HOLDER_MOU_MARKETING_ROLLBACK_URL:'https://holder-mou-rollback---elevate-marketing-xyz.a.run.app'};
 assert.equal((await fresh.run(afterWeb)).schemaVerified,true);
 assert.deepEqual(fresh.applyBatches,[[version]]);
 const oldWriter=setup({initial:canonical.filter(item=>item.version!==version),writer:false});
 await assert.rejects(oldWriter.run(afterWeb),/WRITER_INCOMPATIBLE/);
 assert.equal(oldWriter.applyBatches.length,0);
 const noRollback=setup({initial:canonical.filter(item=>item.version!==version)});
 await assert.rejects(noRollback.run({HOLDER_MOU_PHASE:'after-web'}),/ROLLBACK_REQUIRED/);
 const early=setup();
 await assert.rejects(early.run(afterWeb),/BASELINE_REQUIRED/);
 assert.equal(early.applyBatches.length,0);
 const staleProjection=setup({initial:canonical.filter(item=>item.version!==version),projection:false});
 await assert.rejects(staleProjection.run(),/HOLDER_PROJECTION_READBACK_FAILED/);
 assert.equal(staleProjection.applyBatches.length,0);
 const drift=setup({initial:canonical,holderMou:false});
 await assert.rejects(drift.run(),/HOLDER_MOU_READBACK_FAILED/);
 assert.equal(drift.applyBatches.length,0);
});
test('Store migrations run in chronological order after prior phases and require actual schema and role grants',async()=>{
 const versions=['20261206054804','20261206054805','20261206054849','20261206055151','20261206212100','20261212180000','20261212190000','20261213090000','20261213093000','20261213094500','20261213113053','20261213115438','20261213125957'];
 const s=setup({initial:canonical.filter(item=>!versions.includes(item.version))});
 await s.run();
 assert.deepEqual(s.applyBatches,[versions]);
 for (const field of Object.keys(goodStore)) {
  const missing=setup({initial:canonical,store:{...goodStore,[field]:false}});
  await assert.rejects(missing.run(),/STORE_SCHEMA_READBACK_FAILED/);
  assert.deepEqual(missing.applyBatches,[]);
 }
});
test('reviewed audit mode never applies pending SQL and does not claim schema verification',async()=>{
 const s=setup();const result=await s.run({APPLY_REVIEWED_MIGRATIONS:'false',MIGRATION_CONFIRM:''});assert.equal(result.schemaVerified,false);
 assert.equal(s.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,0);
});
test('changed remote history, unsafe dry run and missing snapshot coverage fail closed',async()=>{
 for(const opts of [{drift:true},{badDryRun:true}]){
  const s=setup(opts);await assert.rejects(s.run(),/REVIEWED_MIGRATION|LMS_RELEASE/);
  assert.equal(s.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,0);
 }
 await assert.rejects(setup({coverage:1}).run(),/SCHEMA_READBACK_FAILED/);
});
test('failed exact-main CI no longer blocks the reviewed release (owner order, Dec 23, 2026)',async()=>{
 const initial=canonical.filter(item=>item.version!=='20261208130000');
 const s=setup({initial,failCI:true});const result=await s.run();assert.equal(result.schemaVerified,true);
 assert.deepEqual(s.applyBatches,[['20261208130000']]);
});
test('source allowlist hashes are exact, immutable reviewed SQL inputs',async()=>{
 const s=setup();await assert.rejects(runReviewedMigrations({env,root:'/missing-source',request:s.request,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{}}),/ENOENT/);
 assert.equal(s.commands.length,0);
});
test('a one-byte change to reviewed SQL prevents every CLI operation',async()=>{
 const temporary=await mkdtemp(join(tmpdir(),'reviewed-source-test-'));
 try{
  await mkdir(join(temporary,'supabase','migrations'),{recursive:true});
  await writeFile(join(temporary,'supabase','migrations',filename(reviewedMigrations[0])),readFileSync(join(root,'supabase','migrations',filename(reviewedMigrations[0]))).toString()+' ');
  const s=setup();await assert.rejects(runReviewedMigrations({env,root:temporary,request:s.request,runCLI:s.runCLI,readHead:()=>sha,verifySource:async()=>{}}),/SOURCE_HASH_MISMATCH/);
  assert.equal(s.commands.length,0);
 }finally{await rm(temporary,{recursive:true,force:true});}
});
test('same production workflow is a dependency before guarded web release, with no arbitrary SQL apply mode',()=>{
 const release=readFileSync(new URL('../../.github/workflows/release-approved-google-web.yml',import.meta.url),'utf8');
 const migration=readFileSync(new URL('../../.github/workflows/supabase-migrations.yml',import.meta.url),'utf8');
 assert.match(release,/schema:\n\s+needs: \[schema-admission\]/);
 assert.match(release,/uses: \.\/\.github\/workflows\/supabase-migrations.yml/);
 assert.match(release,/release:\n\s+needs: \[schema\]/);
 assert.match(release,/Require cleared release hold and pinned main-ancestor revision before schema writes/);
 assert.doesNotMatch(release,/requireExactLmsCI/);
 assert.match(migration,/environment: production/);assert.match(migration,/actions: read/);
 assert.match(migration,/version: 3\.4\.0/);assert.doesNotMatch(migration,/--include-all|--admin|--force|--bypass/);
 assert.match(migration,/test "\$MIGRATION_SCOPE" = 'reviewed-2912'/);
 assert.doesNotMatch(migration,/run: supabase db push\s*$/m);
});

test('autonomous recovery requires its private ledger and verified RPC, even on a recorded release', async () => {
 const initial=canonical.filter(item=>item.version!=='20261208130000');
 const missing=setup({initial,recoveryPrerequisites:false});
 await assert.rejects(missing.run(),/RECOVERY_PREREQUISITES_FAILED/);
 assert.deepEqual(missing.commands,[]);
 const bad=setup({initial,recovery:false});
 await assert.rejects(bad.run(),/RECOVERY_DISPOSITION_READBACK_FAILED/);
 assert.deepEqual(bad.applyBatches,[['20261208130000']]);
 const drifted=setup({initial:canonical,recovery:false});
 await assert.rejects(drifted.run(),/RECOVERY_DISPOSITION_READBACK_FAILED/);
 assert.deepEqual(drifted.commands,[]);
 const accepted=setup({initial});
 assert.equal((await accepted.run()).schemaVerified,true);
 assert.deepEqual(accepted.dryBatches,[['20261208130000']]);
 assert.deepEqual(accepted.applyBatches,accepted.dryBatches);
});
test('worker claim migration refuses source drift, public grants or a stale installed routine',async()=>{
 const initial=canonical.filter(item=>item.version!=='20261211123426');
 const drift=setup({initial,terminalClaim:false});
 await assert.rejects(drift.run(),/TERMINAL_CLAIM_READBACK_FAILED/);
 assert.deepEqual(drift.commands,[]);
 const stale=setup({initial,terminalAfter:false});
 await assert.rejects(stale.run(),/TERMINAL_CLAIM_READBACK_FAILED/);
 assert.deepEqual(stale.applyBatches,[['20261211123426']]);
 const already=setup({initial:canonical,terminalAfter:false});
 await assert.rejects(already.run(),/TERMINAL_CLAIM_READBACK_FAILED/);
 assert.deepEqual(already.commands,[]);
});
test('recovery gate includes worker leases, execution receipts and recursive job prerequisites', () => {
 for (const field of ['lease_expires_at','heartbeat_at','execution_generation','ultimate_job_attempt_history',
   'ultimate_autopilot_job_ready','ultimate_autopilot_pools','next_attempt_at','signature']) {
   assert.ok(recoveryPrerequisitesQuery.includes(field),field);
 }
});

test('CLI out-of-order guard is satisfied only inside exact isolated history plus reviewed pending files',async()=>{
 // CLI v3.4.0 reconciles local files in lexical version order and requires
 // include-all for older gaps. The actual executable is also tested on isolated PostgreSQL.
 const initial=[...parisBaseline,{version:'20260526000001',name:'legacy_prefix_version'},{version:'2026052600000100',name:'legacy_long_version'},{version:'20261129210222',name:'learner_billing_release_read_access'}];
 const s=setup({initial,strictOrder:true});
 const result=await s.run();assert.equal(result.baselineVerified,true);
 const pushes=s.commands.filter(args=>args[0]==='db');assert.equal(pushes.length,86);
 // The dedicated candidate receipt successor adds one dry-run and one apply.
 assert.ok(pushes.every(args=>args.includes('--remote')&&args.includes('--skip-vault')));
 // 56 -> 70 include-all pushes after the Dec 24, 2026 registration of the
 // Dec 20 batch (20261220130000/130400/150000): the new highest versions make
 // fourteen more phase pushes reconcile older gaps via --include-all. Total
 // push count is unchanged (76) — the batch joins an existing push.
 // The Dec 24 Supersonic registration (20261224110000) appends to that same
 // first batch, so both counts are unchanged again (76 total, 70 include-all).
 // The Dec 25 lease-heartbeat registration (20261225210000) appends to that
 // same first batch too, so the total is unchanged again — but once it is in
 // history it sits above the three Invicta versions, so their three phase
 // pushes (dry-run + apply each) reconcile via --include-all: 70 -> 76.
 assert.equal(pushes.filter(args=>args.includes('--include-all')).length,80);
 assert.ok(s.commands.some(args=>args[0]==='migration'&&args[1]==='fetch'&&args.includes('--remote')));
 assert.deepEqual(result.migrations,canonical.filter(item=>item.version!=='20261207070400'&&!parisBaseline.some(old=>old.version===item.version)).map(item=>item.version));
 assert.ok(s.commands.every(args=>!args.includes('repair')&&!args.includes('--include-seed')&&!args.includes('--include-roles')));
});
test('unexpected fetched files prevent isolated push rather than widening include-all scope',async()=>{
 const s=setup({injectFile:true});await assert.rejects(s.run(),/FETCH_HISTORY_MISMATCH/);
 assert.equal(s.commands.filter(args=>args[0]==='db').length,0);
});

test('CLI diagnostic emits fixed categories, never secret or historical SQL content',()=>{
 const sensitive='postgres://postgres:secret-password@host/db SELECT private_data';
 for(const [failure,category] of [
  [{error:{code:'ETIMEDOUT',message:sensitive}},'timeout'],
  [{error:{code:'ENOBUFS',message:sensitive}},'output_limit'],
  [{error:{code:'ENOENT',message:sensitive}},'executable_missing'],
  [{error:{code:'EACCES',message:sensitive}},'executable_denied'],
  [{error:{code:'UNKNOWN',message:sensitive}},'spawn_error'],
  [{signal:'SIGTERM'},'terminated'],
  [{stderr:'failed to write migration: '+sensitive},'migration_filesystem'],
  [{stderr:'password authentication failed '+sensitive},'database_authentication'],
  [{stderr:'failed to connect '+sensitive},'database_connection'],
  [{stderr:'cannot scan '+sensitive},'history_read'],
  [{stderr:'permission denied '+sensitive},'permission_denied'],
  [{stderr:sensitive},'nonzero_exit'],
 ]){
  assert.throws(()=>runReviewedCLI(['migration','fetch','--linked'],{env},()=>({status:1,...failure})),
   {message:'REVIEWED_MIGRATION_CLI_FAILED:migration_fetch_'+category});
 }
 assert.throws(()=>runReviewedCLI(['db','push'],{env},()=>{throw Error(sensitive)}),
   {message:'REVIEWED_MIGRATION_CLI_FAILED:db_push_spawn_error'});
 assert.throws(()=>runReviewedCLI([sensitive],{env},()=>({status:1,stderr:sensitive})),
   {message:'REVIEWED_MIGRATION_CLI_FAILED:unknown_nonzero_exit'});
 assert.equal(runReviewedCLI(['db','push','--dry-run'],{env},()=>({status:0,stdout:'dry-run receipt',stderr:''})),'dry-run receipt\n');
});
test('CLI failures classify into stable redacted classes from representative stderr',()=>{
 const cases=[
  ['failed to connect to postgres: failed to connect to `host=aws-1-us-east-2.pooler.supabase.com user=postgres.cuxzzpsyufcewtmicszk database=postgres`: failed SASL auth: FATAL: password authentication failed for user "postgres.cuxzzpsyufcewtmicszk" (28P01)','AUTH_FAILED'],
  ['IPv6 is not supported on your current network: dial tcp [2600:1f16:1a70:9000:ab9c:ea7d:27fd:f409]:5432: connect: network is unreachable','NETWORK_UNREACHABLE'],
  ['failed to connect to postgres: dial tcp 3.131.201.192:5432: connect: connection refused','NETWORK_UNREACHABLE'],
  ['failed to connect to postgres: dial tcp: lookup db.cuxzzpsyufcewtmicszk.supabase.co on 10.0.0.2:53: no such host','DNS_FAILURE'],
  ['failed to connect to postgres: dial tcp 198.18.239.112:5432: i/o timeout','TIMEOUT'],
  ['tls: failed to verify certificate: x509: certificate signed by unknown authority','TLS_FAILURE'],
  ['Remote migration versions not found in local migrations directory.','HISTORY_MISMATCH'],
  ['ERROR: canceling statement due to lock timeout (SQLSTATE 55P03)','LOCK_TIMEOUT'],
  ['ERROR: canceling statement due to statement timeout (SQLSTATE 57014)','STATEMENT_TIMEOUT'],
  ['ERROR: must be owner of function f (SQLSTATE 42501)','PERMISSION_DENIED'],
  ['ERROR: relation "t" already exists (SQLSTATE 42P07)','ALREADY_EXISTS'],
  ['ERROR: function f() does not exist (SQLSTATE 42883)','MISSING_OBJECT'],
  ['ERROR: syntax error at or near "x" (SQLSTATE 42601)','SQL_SYNTAX'],
  ['ERROR: new row violates check constraint "c" (SQLSTATE 23514)','SQL_ERROR'],
  ['some unexpected CLI complaint with no known signature','OTHER'],
 ];
 for(const [stderr,expected] of cases)assert.equal(classifyCliFailure(stderr),expected,stderr);
 assert.equal(classifyCliFailure('',{error:Object.assign(Error('spawnSync supabase ETIMEDOUT'),{code:'ETIMEDOUT'}),signal:'SIGTERM'}),'TIMEOUT');
 assert.equal(formatCliFailure(['migration','fetch','--linked'],{status:1,stdout:'',stderr:cases[0][0]},env).tag,'REVIEWED_MIGRATION_CLI_FAILED:migration_fetch:AUTH_FAILED');
 assert.equal(formatCliFailure(['db','push','--remote','--dry-run'],{status:1,stdout:'',stderr:'Remote migration versions not found in local migrations directory.'},env).diagnostic,'REVIEWED_MIGRATION_CLI_DIAGNOSTIC:db_push_dry_run:HISTORY_MISMATCH');
});
test('CLI diagnostics can never leak the database password, tokens or connection URLs',()=>{
 const stderr=[
  'Using database password from env var...',
  'failed to connect using postgres://postgres:'+env.SUPABASE_DB_PASSWORD+'@aws-1-us-east-2.pooler.supabase.com:5432/postgres?connect_timeout=10',
  'retry dsn=postgresql://postgres.cuxzzpsyufcewtmicszk:p%40ss%2Fword@aws-1-us-east-2.pooler.supabase.com:6543/postgres password='+env.SUPABASE_DB_PASSWORD,
  'management token '+env.SUPABASE_ACCESS_TOKEN+' rejected',
  'FATAL: password authentication failed for user "postgres.cuxzzpsyufcewtmicszk" (28P01)',
 ].join('\n');
 const {tag,diagnostic}=formatCliFailure(['migration','fetch','--linked'],{status:1,stdout:'',stderr},env);
 const redacted=redactCliDiagnosticText(stderr,env);
 for(const surface of [tag,diagnostic,redacted]){
  assert.ok(!surface.includes(env.SUPABASE_DB_PASSWORD),'raw password leaked');
  assert.ok(!surface.includes(env.SUPABASE_ACCESS_TOKEN),'access token leaked');
  assert.ok(!surface.includes('p%40ss'),'percent-encoded password leaked');
  assert.ok(!/postgres(?:ql)?:\/\//.test(surface),'connection URL leaked');
 }
 assert.equal(tag,'REVIEWED_MIGRATION_CLI_FAILED:migration_fetch:AUTH_FAILED');
 assert.equal(diagnostic,'REVIEWED_MIGRATION_CLI_DIAGNOSTIC:migration_fetch:AUTH_FAILED');
 assert.ok(reviewedErrorPattern.test(tag));
 assert.ok(!reviewedErrorPattern.test('REVIEWED_MIGRATION_CLI_FAILED:migration_fetch:'+env.SUPABASE_DB_PASSWORD),'a poisoned tag must stay masked by the entry point');
});
test('a classified CLI failure still fails closed before any push is attempted',async()=>{
 const s=setup({failClassified:true});
 await assert.rejects(s.run(),/REVIEWED_MIGRATION_CLI_FAILED:migration_fetch:AUTH_FAILED/);
 assert.equal(s.commands.filter(args=>args[0]==='db').length,0);
});

test('actual CLI logger never emits historical SQL or arbitrary text on a failure', (t) => {
 const marker = "SELECT 'synthetic-private-statement';";
 const log = t.mock.method(console, 'error', () => {});
 assert.throws(() => runReviewedCLI(['migration','fetch','--linked'], {env},
   () => ({status:1, stdout: marker, stderr:'failed to read migration history: '+marker})),
   {message:'REVIEWED_MIGRATION_CLI_FAILED:migration_fetch_history_read'});
 assert.deepEqual(log.mock.calls.map(call=>call.arguments), [
   ['REVIEWED_MIGRATION_CLI_DIAGNOSTIC:migration_fetch:OTHER'],
 ]);
});


test('legacy destructive history repair confirmation fails closed even for audit mode',()=>{
  for(const apply of ['false','true']) {
    assert.throws(()=>validateReviewedIdentity({...env,APPLY_REVIEWED_MIGRATIONS:apply,MIGRATION_CONFIRM:'REPAIR_MISSING_581'},sha),/REVIEWED_MIGRATION_HISTORY_REPAIR_FORBIDDEN/);
  }
});

test('a successful ledger without the required PARIS catalog evidence fails closed',async()=>{
 for(const paris of [null,{functions:false,columns:true,ledger_trigger:true},{functions:true,columns:false,ledger_trigger:true},{functions:true,columns:true,ledger_trigger:false}]) {
  const s=setup({initial:canonical,paris});
  await assert.rejects(s.run(),/PARIS_SCHEMA_READBACK_FAILED/);
  assert.equal(s.commands.some(args=>args[0]==='db'&&!args.includes('--dry-run')),false);
 }
});

test('the exact approved commit does not bypass interrupted migration or policy drift',async()=>{
 const interrupted=setup({failApply:true});
 await assert.rejects(interrupted.run(),/db_push_terminated/);
 assert.equal(interrupted.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,1);
 const drift=setup({policyAfter:goodPolicies.map((row,i)=>i?row:{...row,policies:[{using:'changed'}]})});
 await assert.rejects(drift.run(),/PARIS_POLICY_READBACK_FAILED/);
 assert.equal(drift.commands.filter(args=>args[0]==='db'&&!args.includes('--dry-run')).length,1);
});


const checkpointVersion='20261204120000', mergeFenceVersion='20261204120500';
const priorOther=canonical.filter(item=>!parisBaseline.some(old=>old.version===item.version)&&![checkpointVersion,mergeFenceVersion].includes(item.version));
const versions=rows=>rows.map(row=>row.version);

test('fresh and partial original-eight prefixes are separate exact phases before ninth',async()=>{
 for(const prefixLength of [0,3]){
  const first=parisBaseline.slice(prefixLength);
  const s=setup({initial:[...priorOther,...parisBaseline.slice(0,prefixLength)]});
  const result=await s.run();
  assert.equal(result.schemaVerified,true);
  assert.deepEqual(s.dryBatches,[versions(first),[checkpointVersion],[mergeFenceVersion]]);
  assert.deepEqual(s.applyBatches,s.dryBatches);
  assert.deepEqual(s.phases,['baseline','baseline','baseline','checkpoint','checkpoint','checkpoint','merge-fence','merge-fence']);
 }
});

test('fully applied v10 history reads only the exact new profile and does not replay',async()=>{
 const s=setup({initial:canonical});
 assert.equal((await s.run()).baselineVerified,true);
 assert.deepEqual(s.dryBatches,[]);
 assert.deepEqual(s.applyBatches,[]);
 assert.deepEqual(s.phases,['merge-fence','merge-fence']);
});

test('phase-one failure or bad baseline readback never stages ninth',async()=>{
 for(const failApply of [true,false]){
  const s=setup({initial:priorOther,failApply,parisBefore:{functions:false,columns:true,ledger_trigger:true}});
  await assert.rejects(s.run(),failApply?/CLI_FAILED/:/PARIS_SCHEMA_READBACK_FAILED/);
  assert.deepEqual(s.dryBatches,[versions(parisBaseline)]);
  assert.deepEqual(s.applyBatches,[versions(parisBaseline)]);
 }
});

test('non-prefix or ninth without all original rows fails before any CLI operation',async()=>{
 for(const initial of [parisBaseline.slice(1),[...parisBaseline.slice(0,3),canonical.find(x=>x.version===checkpointVersion)]]){
  const s=setup({initial});
  await assert.rejects(s.run(),/PARIS_BASELINE_HISTORY_INVALID/);
  assert.deepEqual(s.commands,[]);
 }
});

test('read-only audit does not apply or claim a ninth dry-run if baseline is incomplete',async()=>{
 const s=setup({initial:priorOther});
 const result=await s.run({APPLY_REVIEWED_MIGRATIONS:'false',MIGRATION_CONFIRM:''});
 assert.equal(result.schemaVerified,false);
 assert.deepEqual(result.dryRunMigrations,versions(parisBaseline));
 assert.deepEqual(s.applyBatches,[]);
});


test('v10 requires verified paused policy and drained workflow runs before even staging SQL',async()=>{
 const throughNinth=canonical.filter(item=>item.version!==mergeFenceVersion);
 for(const policy of [{fencePaused:false},{fenceActive:true}]){
  const s=setup({initial:throughNinth,...policy});
  await assert.rejects(s.run(),/PARIS_MERGE_FENCE_(?:NOT_QUIESCENT|RUNS_NOT_DRAINED)/);
  assert.deepEqual(s.dryBatches,[]);
  assert.deepEqual(s.applyBatches,[]);
 }
 const s=setup({initial:throughNinth});
 assert.equal((await s.run()).baselineVerified,true);
 assert.deepEqual(s.dryBatches,[[mergeFenceVersion]]);
 assert.deepEqual(s.applyBatches,[[mergeFenceVersion]]);
});

test('a combined production apply does not write earlier phases when v10 is not quiescent',async()=>{
 for (const blocked of [{fencePaused:false},{fenceActive:true}]) {
   const s=setup({initial:priorOther,...blocked});
   await assert.rejects(s.run(),/PARIS_MERGE_FENCE_(?:NOT_QUIESCENT|RUNS_NOT_DRAINED)/);
   assert.deepEqual(s.commands,[]);
   assert.deepEqual(s.dryBatches,[]);
   assert.deepEqual(s.applyBatches,[]);
 }
});

test('verifies the paid Council reservation function even when its migration is already recorded',async()=>{
 const s=setup({initial:canonical,council:false});
 await assert.rejects(s.run(),/COUNCIL_RESERVATION_READBACK_FAILED/);
 assert.equal(s.applyBatches.length,0);
});

test('missing onboarding columns stop the combined push before earlier phases can write', async () => {
  const execution = setup({ orientationPrerequisites: false });
  await assert.rejects(execution.run(), /ORIENTATION_PREREQUISITES_FAILED/);
  assert.deepEqual(execution.commands, []);
  assert.deepEqual(execution.applyBatches, []);
});










test('missing course equivalence blocks all production migrations before the first CLI write',async()=>{
 for (const catalog of [[],[{id:'old',program_id:'a',is_required:true,partner_name:'Coursera'}]]) {
   const job=setup({catalog});
   await assert.rejects(job.run(),/REVIEWED_MIGRATION_TRAINING_REPLACEMENTS_REQUIRED/);
   assert.deepEqual(job.commands,[]);
 }
});

test('Invicta applies the exact three independently verified migration phases and never stages ahead of failed readback',async()=>{
 const versions=invictaExecutionMigrations.map(item=>item.version);
 const upgrade='20261225233000';
 const initial=canonical.filter(item=>!versions.includes(item.version)&&item.version!==upgrade&&item.version!==invictaCandidateReceiptUpgrade.version);
 const good=setup({initial});
 await good.run();
 assert.deepEqual(good.applyBatches,[...versions.map(v=>[v]),[upgrade],[invictaCandidateReceiptUpgrade.version]]);
 const broken=setup({initial,invictaReadback:[false,true,true]});
 await assert.rejects(broken.run(),/INVICTA_READBACK_FAILED/);
 assert.deepEqual(broken.applyBatches,[[versions[0]]]);
 const missing=setup({initial,invictaPrereqs:false});
 await assert.rejects(missing.run(),/INVICTA_PREREQUISITES_FAILED/);
 assert.deepEqual(missing.commands,[]);
 const installed=setup({initial:canonical,invictaReadback:[true,false,true]});
 await assert.rejects(installed.run(),/INVICTA_READBACK_FAILED/);
 assert.deepEqual(installed.commands,[]);
});

test('Invicta inspection upgrade verifies the exact predecessor before its write and successor after its receipt',async()=>{
 const upgrade='20261225233000';
 const initial=canonical.filter(item=>item.version!==upgrade);
 const good=setup({initial});
 await good.run();
 assert.deepEqual(good.applyBatches,[[upgrade]]);
 const oldDrift=setup({initial,invictaPredecessor:false});
 await assert.rejects(oldDrift.run(),/INVICTA_READBACK_FAILED/);
 assert.deepEqual(oldDrift.applyBatches,[]);
 const newDrift=setup({initial,invictaPredecessor:true,invictaReadback:[false,true,true]});
 await assert.rejects(newDrift.run(),/INVICTA_READBACK_FAILED/);
 assert.deepEqual(newDrift.applyBatches,[[upgrade]]);
 const installed=setup({initial:canonical,invictaPredecessor:false});
 await installed.run();
 assert.deepEqual(installed.applyBatches,[]);
 const badHistory=setup({initial:canonical.filter(item=>item.version!==invictaExecutionMigrations[0].version)});
 await assert.rejects(badHistory.run(),/INVICTA_HISTORY_INVALID/);
 assert.deepEqual(badHistory.applyBatches,[]);
});


test('Invicta candidate receipt upgrade proves old contract before write and new exact model contract after receipt',async()=>{
 const upgrade=invictaCandidateReceiptUpgrade.version;
 const initial=canonical.filter(item=>item.version!==upgrade);
 const good=setup({initial});
 await good.run();
 assert.deepEqual(good.applyBatches,[[upgrade]]);
 const oldDrift=setup({initial,candidatePredecessor:false});
 await assert.rejects(oldDrift.run(),/INVICTA_READBACK_FAILED/);
 assert.deepEqual(oldDrift.applyBatches,[]);
 const newDrift=setup({initial,candidatePredecessor:true,invictaReadback:[true,false,true]});
 await assert.rejects(newDrift.run(),/INVICTA_READBACK_FAILED/);
 assert.deepEqual(newDrift.applyBatches,[[upgrade]]);
 const installed=setup({initial:canonical,candidatePredecessor:false});
 await installed.run();
 assert.deepEqual(installed.applyBatches,[]);
});


test('Invicta receipt SQL changes only the exact provider runtime identity and preserves the prior guards',()=>{
 const source=readFileSync(join(root,'supabase/migrations/20261225132500_invicta_candidate_atomic_ledger.sql'),'utf8');
 const successor=readFileSync(join(root,'supabase/migrations',filename(invictaCandidateReceiptUpgrade)),'utf8');
 const provider=readFileSync(join(root,'lib/ai/providers/elevate.ts'),'utf8');
 const adapter=readFileSync(join(root,'lib/invicta/customer-model-adapter.ts'),'utf8');
 const candidate=readFileSync(join(root,'lib/invicta/customer-coding-candidate.ts'),'utf8');
 const catalog=readFileSync(join(root,'lib/invicta/model-catalog.ts'),'utf8');
 const transitionBody=sql=>sql.split('create or replace function public.transition_invicta_candidate_v1')[1].split('as $$')[1].split('$$;')[0];
 const before=transitionBody(source), after=transitionBody(successor);
 const hash=value=>createHash('sha256').update(value).digest('hex');
 assert.equal(hash(before),'b2d4357234a209f7c943c5f79a378a0abbf56c5cf12af3e2a3da92ea3b67c40e');
 assert.equal(after,before.replace("when 'elevate' then 'elevate-local'","when 'elevate' then 'elevate-admin-runtime'"));
 assert.equal(hash(after),'cc423323d541c6ecec004ca6119cba52d60d1a912211f5082052a6fed16c3e27');
 assert.equal(hash(successor),invictaCandidateReceiptUpgrade.sha256);
 for(const code of [provider,catalog]) assert.match(code,/'elevate-admin-runtime'/);
 for(const code of [adapter,candidate]) assert.match(code,/exactInvictaModelRoute\(job.modelId\)/);
 assert.match(successor,/INVICTA_RECEIPT_CONTRACT_PREDECESSOR_UNVERIFIED/);
 assert.match(successor,/INVICTA_RECEIPT_CONTRACT_SUCCESSOR_UNVERIFIED/);
 assert.match(successor,/not has_function_privilege\('authenticated',p.oid,'execute'\)/);
});

const generations=[
  ['20261226151000','paris_atomic_core_dispatch'],
  ['20261226190000','paris_no_attempt_ceiling'],
  ['20261227090000','paris_claim_reconciles_orphaned_runs'],
];
for (const [version,name] of generations) {
  test(`claim verification pins the exact SQL body for ${name}`,()=>{
    const sql=readFileSync(new URL(`../../supabase/migrations/${version}_${name}.sql`,import.meta.url),'utf8');
    const body=sql.match(/function public\.claim_paris_core_dispatch\([\s\S]*?as \$\$([\s\S]*?)\$\$;/i)?.[1];
    assert.ok(body);
    const history=generations.filter(([v])=>v<=version).map(([version,name])=>({version,name}));
    assert.equal(parisCoreClaimDigest(history),createHash('sha256').update(body).digest('hex'));
  });
}
test('claim verification pins the exact SQL body for paris_claim_owner_agent',()=>{
  const sql=readFileSync(new URL('../../supabase/migrations/20270102023000_paris_claim_owner_agent.sql',import.meta.url),'utf8');
  const body=sql.match(/function public\.claim_paris_core_dispatch\([\s\S]*?as \$function\$([\s\S]*?)\$function\$/i)?.[1];
  assert.ok(body);
  const history=[...generations,['20270102023000','paris_claim_owner_agent']].map(([version,name])=>({version,name}));
  assert.equal(parisCoreClaimDigest(history),createHash('sha256').update(body).digest('hex'));
  assert.equal(parisCoreClaimDigest([{version:'20270102023000',name:'unreviewed'}]),parisCoreClaimDigest([]));
});
test('an unknown migration name cannot authorize the newer claim body',()=>{
  assert.equal(parisCoreClaimDigest([{version:'20261227090000',name:'unreviewed'}]),parisCoreClaimDigest([]));
});

// Every installed generation of a pinned function must be the digest
// the readback selects for a history ending at that generation —
// the recurrence stopper for the stale-pin failures (Dec 30, 2026:
// guard prefixes 20261213112000 / 20261223120000 / 20261226151000 and
// the unconditional reconcile pin selected SUCCESSOR bodies, so
// correctly-applied releases failed their own readback).
const pinnedFunctionBody=(sql,fn)=>{
  const esc=fn.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const match=sql.match(new RegExp('function '+esc+'\\([\\s\\S]*?as \\$(function)?\\$([\\s\\S]*?)\\$\\1?\\$;','i'));
  assert.ok(match,`body extractable for ${fn}`);
  return match[2];
};
const guardGenerations=[
  ['20261213112000','paris_execution_lease'],
  ['20261223120000','paris_terminal_failed_status'],
  ['20261225210000','paris_lease_heartbeat'],
  ['20261226151000','paris_atomic_core_dispatch'],
  ['20261226170000','paris_priority_redrive_guard'],
  ['20261226210000','paris_claim_lease_window'],
  ['20261229040000','paris_dissent_reengagement_guard'],
  ['20261229140000','paris_guard_proof_diagnostics'],
  ['20261231120000','paris_inprocess_validation_evidence'],
];
for (const [version,name] of guardGenerations) {
  test(`guard verification pins the exact SQL body for ${name}`,()=>{
    const sql=readFileSync(new URL(`../../supabase/migrations/${version}_${name}.sql`,import.meta.url),'utf8');
    const body=pinnedFunctionBody(sql,'public.guard_paris_execution');
    const history=guardGenerations.filter(([v])=>v<=version).map(([version,name])=>({version,name}));
    assert.equal(parisExecutionGuardDigest(history),createHash('sha256').update(body).digest('hex'));
  });
}
const reconcileGenerations=[
  ['20261226151000','paris_atomic_core_dispatch'],
  ['20261226190000','paris_no_attempt_ceiling'],
];
for (const [version,name] of reconcileGenerations) {
  test(`reconcile verification pins the exact SQL body for ${name}`,()=>{
    const sql=readFileSync(new URL(`../../supabase/migrations/${version}_${name}.sql`,import.meta.url),'utf8');
    const body=pinnedFunctionBody(sql,'public.reconcile_paris_unbound_dispatch');
    const history=reconcileGenerations.filter(([v])=>v<=version).map(([version,name])=>({version,name}));
    assert.equal(parisReconcileDigest(history),createHash('sha256').update(body).digest('hex'));
  });
}
const workbookGenerations=[
  ['20261228143500','hvac_workbook_course_version_continuity'],
  ['20261229191000','wrong_deny_hvac_workbook_program_enrollments'],
  ['20261230134500','workbook_edit_access_course_enrollments'],
];
for (const [version,name] of workbookGenerations) {
  test(`workbook verification pins the exact SQL body for ${name}`,()=>{
    const sql=readFileSync(new URL(`../../supabase/migrations/${version}_${name}.sql`,import.meta.url),'utf8');
    const body=pinnedFunctionBody(sql,'public.can_edit_digital_workbook');
    const history=workbookGenerations.filter(([v])=>v<=version).map(([version,name])=>({version,name}));
    assert.equal(parisWorkbookEditDigest(history),createHash('md5').update(body).digest('hex'));
  });
}
test('the instructor read query follows the installed workbook generation',()=>{
  const intermediate=workbookGenerations.slice(0,2).map(([version,name])=>({version,name}));
  assert.match(hvacInstructorReadQueryFor(intermediate),/md5\(p\.prosrc\)='49c88a2b05b3830b10be9116e801477f'/);
  assert.doesNotMatch(hvacInstructorReadQueryFor(intermediate),/31d6bda7e3ab1617a971f9c18309fac9/);
  const full=workbookGenerations.map(([version,name])=>({version,name}));
  assert.equal(hvacInstructorReadQueryFor(full),hvacInstructorReadQuery);
});

// The UPDATE target is not in scope inside a FROM join's ON clause in PostgreSQL.
// Keep the target correlation in WHERE; retain every original course/module guard.
test('lesson walk checkpoint repair uses legal target correlation and exact reviewed digest',()=>{
 const item=reviewedMigrations.find(({version})=>version==='20261231044500');
 assert.ok(item);
 const source=readFileSync(join(root,'supabase/migrations',filename(item)),'utf8');
 assert.equal(createHash('sha256').update(source).digest('hex'),item.sha256);
 const first=source.match(/update public\.module_completion_rules r[\s\S]*?;/i)?.[0];
 assert.ok(first);
 assert.match(first,/from public\.module_completion_rules prev, public\.course_lessons cl\s+where cl\.id = r\.required_checkpoint_lesson_id\s+and cl\.module_id = r\.module_id\s+and prev\.course_id = r\.course_id\s+and prev\.module_id = r\.required_previous_module_id;/i);
});

// The final readback must attest the reviewed successor, not the retired
// settlement body. Derive the expected digest from the committed SQL.
test('store settlement readback pins the reviewed provider-neutral migration body',()=>{
 const migration=readFileSync(new URL('../../supabase/migrations/20261231050000_rename_retired_stripe_identifiers_to_provider.sql',import.meta.url),'utf8');
 const match=migration.match(/CREATE OR REPLACE FUNCTION public\.settle_paid_implementation_order\([\s\S]*?AS \$function\$([\s\S]*?)\$function\$/);
 assert.ok(match,'reviewed successor function missing');
 const digest=createHash('sha256').update(match[1]).digest('hex');
 const verifier=readFileSync(new URL('./reviewed-stabilization-migrations.mjs',import.meta.url),'utf8');
 assert.ok(verifier.includes("('public.settle_paid_implementation_order(uuid)','"+digest+"')"));
});
