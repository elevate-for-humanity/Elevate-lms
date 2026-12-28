// Exact reviewed additions, separate from existing Hub migrations/receipts.
export const invictaExecutionMigrations = Object.freeze([
  Object.freeze({version:'20261225131000', name:'invicta_owned_workspace_inspection', sha256:'58099adbd59db91a2515ceda097fd9d91253730bd6071e15a3509a99a57f6e76'}),
  Object.freeze({version:'20261225132500', name:'invicta_candidate_atomic_ledger', sha256:'5c7fddbfadd890284425e3c12c35cbb45d50e28e4950f6f5acf73dccaf27fec4'}),
  Object.freeze({version:'20261225133800', name:'invicta_play_safety_privacy_requests', sha256:'36cf97da2c5d493b9c92ac44fe301bfaa7b55f9060b44e5de0ce5f79be981b5f'}),
]);
const functionCheck = (entries) => `(
  select count(*)=${entries.length} from (values
    ${entries.map(([signature,digest])=>`('${signature}','${digest}')`).join(',\n    ')}
  ) approved(signature,digest) join pg_proc p on p.oid=to_regprocedure(approved.signature)
  where not p.prosecdef and p.proconfig @> array['search_path=""']
    and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=approved.digest
    and not has_function_privilege('anon',p.oid,'execute')
    and not has_function_privilege('authenticated',p.oid,'execute')
    and has_function_privilege('service_role',p.oid,'execute')
)`;
const columnsCheck = (entries) => `not exists (
  select 1 from (values ${entries.map(([table,cols])=>`('${table}','${cols}')`).join(',\n')}) required(tbl,cols)
  cross join lateral unnest(string_to_array(required.cols,' ')) expected(field)
  where not exists (
    select 1 from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_type t on t.oid=a.atttypid
    where c.oid=to_regclass('public.'||required.tbl) and c.relrowsecurity
      and a.attnum>0 and not a.attisdropped
      and a.attname=split_part(expected.field,':',1)
      and t.typname=split_part(expected.field,':',2) and t.typnamespace='pg_catalog'::regnamespace
      and has_table_privilege('service_role',c.oid,'select')
  )
)`;
const canonical = functionCheck([
  ['public.ensure_studio_plan_graph_v1(jsonb,jsonb,jsonb)','7584ff38c368a09e0fa8a7ae67f0f33bc165a2555be9f718ba12e61f59098b58'],
  ['public.project_studio_plan_checkpoint_v1(uuid,uuid,uuid,integer,jsonb,boolean)','c937b647f12a2a8f5f96d8eeba6a3aabd3e58d0c5f1d44c231db97715176d295'],
]);
const roles = `exists(select 1 from pg_roles where rolname='service_role' and rolbypassrls)
  and exists(select 1 from pg_roles where rolname='anon' and not rolbypassrls)
  and exists(select 1 from pg_roles where rolname='authenticated' and not rolbypassrls)`;
const common = [
 ['profiles','id:uuid role:text'],
 ['invicta_customer_workspaces','id:uuid user_id:uuid status:text github_connected:bool github_repo_full_name:text supabase_connected:bool supabase_project_ref:text'],
 ['studio_runs','id:uuid user_id:uuid status:text context:jsonb idempotency_key:text checkpoint_version:int4 active_step_id:uuid result:jsonb completed_at:timestamptz updated_at:timestamptz'],
 ['studio_run_steps','id:uuid run_id:uuid input:jsonb status:text attempts:int4 output:jsonb error:jsonb evidence:jsonb started_at:timestamptz completed_at:timestamptz updated_at:timestamptz'],
 ['studio_run_events','run_id:uuid step_id:uuid event_type:text level:text message:text payload:jsonb'],
 ['ai_memory','scope:text key:text content:text value:text user_id:uuid'],
];
const billing = [
 ['user_app_subscriptions','user_id:uuid app_slug:text plan:text status:text current_period_end:timestamptz trial_ends_at:timestamptz'],
 ['subscription_plans','slug:text active:bool limits:jsonb'],
 ['user_app_credit_wallets','user_id:uuid app_slug:text balance:int4 lifetime_used:int4 updated_at:timestamptz'],
 ['user_app_credit_ledger','id:uuid user_id:uuid app_slug:text operation:text credits_delta:int4 balance_after:int4 source:text metadata:jsonb'],
 ['paid_inference_requests','id:uuid actor_id:uuid run_id:uuid scope_key:text provider:text model:text status:text'],
];
const safety = [
 ['invicta_chat_messages','id:uuid user_id:uuid role:text body:text'],
 ['account_deletion_requests','id:uuid user_id:uuid email:text status:text notes:text created_at:timestamptz'],
 ['support_tickets','id:uuid user_id:uuid subject:text description:text status:text priority:text created_at:timestamptz'],
];
const writes = (insert,update) => `not exists (
  select 1 from (values ${[...insert.map(t=>[t,'insert']),...update.map(t=>[t,'update'])].map(([t,p])=>`('${t}','${p}')`).join(',')}) req(tbl,priv)
  where not coalesce(has_table_privilege('service_role',to_regclass('public.'||req.tbl),req.priv),false)
)`;
export const invictaExecutionPrerequisitesQuery = `select ${roles} and ${canonical}
  and ${columnsCheck([...common,...billing,...safety])}
  and ${writes(['studio_run_events','user_app_credit_ledger','account_deletion_requests','support_tickets'],['studio_runs','studio_run_steps','user_app_credit_wallets'])}
  and to_regclass('auth.users') is not null as invicta_execution_prerequisites_ready`;
// The original inspection RPCs remain the required contract until the
// separately reviewed lease-reclaim migration has an actual history receipt.
// Reject a mixed or unrecorded successor rather than treating it as installed.
const inspectionPredecessor = functionCheck([
 ['public.admit_invicta_workspace_inspection_v1(uuid,uuid,integer)','a1cdaa5bb0a7699356adaf8a4d6ec8dd9c8355c9acf8451587c400ce4f19b4dd'],
 ['public.claim_invicta_workspace_inspection_v1(uuid)','57ab8f663f0ab224c9734e8b8ae74423ccfe05db858ea069b85c6b8b40050b07'],
 ['public.finish_invicta_workspace_inspection_v1(uuid,uuid,jsonb,text)','b3013b603e587039904406e47231257e31be379c26e51df11fdc529e440cdfa0'],
]);
export const invictaInspectionPredecessorQuery = `select ${inspectionPredecessor}
  and to_regprocedure('public.heartbeat_invicta_workspace_inspection_v1(uuid,uuid)') is null
  as invicta_inspection_predecessor_ready`;
const inspection = functionCheck([
 ['public.admit_invicta_workspace_inspection_v1(uuid,uuid,integer)','a1cdaa5bb0a7699356adaf8a4d6ec8dd9c8355c9acf8451587c400ce4f19b4dd'],
 // Claim/finish bodies replaced by migration 20261225233000 (the
 // inspection lease cure: expired-claim recording on re-claim, the
 // late-settle refusal recorded on the run, and the heartbeat RPC
 // below). Digests are the sha256 of the new prosrc bodies, verified
 // against a rolled-back rehearsal of the migration before landing.
 ['public.claim_invicta_workspace_inspection_v1(uuid)','d7b67221b8d0430a1dabdb55c1af7a4c936b868bc5ae592951a0e3fcd54b02a1'],
 ['public.finish_invicta_workspace_inspection_v1(uuid,uuid,jsonb,text)','ab50e78e0bfae574791495654d6c4ce6e07b8f10cbfd493d0cba31ece84512fc'],
 ['public.heartbeat_invicta_workspace_inspection_v1(uuid,uuid)','591b75d235b8e645d3f5002a46d2959800c5aa279bda2dd9d6ccae06790070d9'],
]);
export const invictaCandidateReceiptUpgrade = Object.freeze({version:'20261226130000',name:'invicta_candidate_model_receipt_contract',sha256:'69417c5670f44c43718493779c73ae4a911785e3c333043ab446ce80c11e8da3'});
const candidateFunctions = (transitionBody) => functionCheck([
 ['public.admit_invicta_candidate_v1(uuid,uuid,text,text,text,text,text)','0b6103b0e0f547d3717c48acf6da1125560c29b3854a3eb8cba71dcba1313a05'],
 ['public.transition_invicta_candidate_v1(uuid,uuid,text,jsonb)',transitionBody],
]);
const candidatePredecessor = candidateFunctions('b2d4357234a209f7c943c5f79a378a0abbf56c5cf12af3e2a3da92ea3b67c40e');
const candidate = candidateFunctions('cc423323d541c6ecec004ca6119cba52d60d1a912211f5082052a6fed16c3e27');
const ledger = `exists(select 1 from pg_class c where c.oid=to_regclass('public.invicta_candidate_jobs')
  and c.relrowsecurity and not exists(select 1 from pg_policy p where p.polrelid=c.oid)
  and not has_table_privilege('anon',c.oid,'select,insert,update,delete,truncate,references,trigger')
  and not has_table_privilege('authenticated',c.oid,'select,insert,update,delete,truncate,references,trigger')
  and has_table_privilege('service_role',c.oid,'select') and has_table_privilege('service_role',c.oid,'insert')
  and has_table_privilege('service_role',c.oid,'update')
  and exists(select 1 from pg_constraint k where k.conrelid=c.oid and k.contype='p' and pg_get_constraintdef(k.oid)='PRIMARY KEY (run_id)')
  and exists(select 1 from pg_constraint k where k.conrelid=c.oid and k.contype='u' and pg_get_constraintdef(k.oid)='UNIQUE (owner_id, request_id)')
  and (select count(*)=4 from pg_constraint k where k.conrelid=c.oid and k.contype='f' and k.confdeltype='r')
) and ${columnsCheck([['invicta_candidate_jobs','run_id:uuid owner_id:uuid request_id:uuid scope:jsonb goal:text path:text base_sha:text model_id:text intensity:text credit_receipt_id:uuid credit_cost:int4 state:text dispatch_id:uuid model_receipt:jsonb checkpoint:jsonb result:jsonb refund_receipt_id:uuid created_at:timestamptz updated_at:timestamptz']])}`;
const play = functionCheck([
 ['public.submit_invicta_play_request_v1(uuid,text,text,text,uuid,text,text)','ccd0c80432023ecbc490f238f1acf2fcf0db6716713613fdf30e04db8ae6bd1f'],
]);
export const invictaCandidateReceiptPredecessorQuery = `select ${candidatePredecessor} and ${ledger} as invicta_candidate_predecessor_ready`;
export const invictaExecutionReadbackQueries = Object.freeze([
 `select ${inspection} as invicta_inspection_ready`,
 `select ${candidate} and ${ledger} as invicta_candidate_ready`,
 `select ${play} as invicta_play_requests_ready`,
]);
export const invictaExecutionReadbackKeys = Object.freeze(['invicta_inspection_ready','invicta_candidate_ready','invicta_play_requests_ready']);
