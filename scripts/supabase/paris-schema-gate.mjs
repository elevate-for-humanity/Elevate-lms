// Explicit allowlist. Changes to SQL, signatures or permissions require independent review.
export const parisMigrations = Object.freeze([
  { version: '20261204112000', name: 'atomic_studio_task_approval', sha256: '3047a8e52e5f497a13851eb4d658fb40a4c5b56a96c1f1c02911aba42514ce30' },
  { version: '20261204112500', name: 'bind_original_studio_task_before_dispatch', sha256: 'cb76018fb1561df623c6712098a981322f8412c8da7dd0428edcd23a424c6722' },
  { version: '20261204113000', name: 'fence_expired_original_studio_dispatch', sha256: 'ce1fdc75c4c14b5e1a01080cf20719e70d4c2428cfc377620c1cbc4e669fd7eb' },
  { version: '20261204113500', name: 'fence_studio_attempt_step_writes', sha256: 'a637614bb77a65ab58409fa038490bf53034a065e7d959a20979add512b3a5f2' },
  { version: '20261204114000', name: 'create_studio_plan_graph_atomically', sha256: 'ee28a300894729abec6e6ed814a7539f44282295ae5039f44bb379802de09d60' },
  { version: '20261204114500', name: 'project_studio_plan_checkpoint_atomically', sha256: 'ff93455da2ad3d1e5763149775523e6a626dae569a3df6f4f7f421afcda2a9a1' },
  { version: '20261204115000', name: 'reconcile_studio_task_snapshot_atomically', sha256: 'e900924a80e5611ca197f73a743d53b2973d1eeed49425d01f155b75446e21b0' },
  { version: '20261204115500', name: 'version_paris_repair_ledger', sha256: 'b471a62aea288888020994b4ef6acef7a629315480ecdbd079ef1be929703f39' },
]);
export const parisCheckpointMigration = Object.freeze({
  version: '20261204120000', name: 'atomic_studio_checkpoint_revisions',
  sha256: '3a70dc0d865f3c601b97e8703ea5a8cdd3937e0e531ef6ae523c972f8679484e',
});
export const parisMergeFenceMigration = Object.freeze({
  version: '20261204120500', name: 'fence_paris_merge_receipt_owner',
  sha256: 'd62f93f3ca935faecaf5e93483e24fcf0a8ee63098ca039f030d9d6f365056e7',
});
export const parisReviewedMigrations = Object.freeze([...parisMigrations, parisCheckpointMigration, parisMergeFenceMigration]);
// Jan 2, 2027 successor phase: migration 20270103160000 re-creates
// approve_studio_task_atomic_v1 with the own-engine provider-confirmation
// error name (the rename commit 004e92272 first tried to carry by editing
// the applied Dec 4 file in place; the file is restored and the rename
// travels as this successor instead). Enrolled in the reviewed set by
// reviewed-stabilization-migrations.mjs as the final PARIS phase.
export const parisOwnEngineMigration = Object.freeze({
  version: '20270103160000', name: 'rename_approval_provider_error_own_engine',
  sha256: '7b0134aa0b44f6447a8e947cd8b0207e46ec0258df82e450abfcadf57bd32630',
});

const expectedFunctions = Object.freeze({
  'public.approve_studio_task_atomic_v1(uuid,uuid)': 'e134f43d20702d98c835e6c28d32fd6fb03de0a23c39dd207c4324e3c9aa9c67',
  'public.claim_studio_run_step_atomic_v1(uuid,uuid,integer)': '9e3d771f4718d205322dbac28aa2e3d905b7c714c07b3c39a74ecf2730d57b1a',
  'public.bind_original_studio_task_v1(jsonb,jsonb)': 'b97bf1d1b422d944abeb43c2553dd2502de2cd67bc20ed623828552d652c17e6',
  'public.note_original_studio_dispatch_expiry_v1(uuid,integer,timestamptz,uuid,timestamptz,text)': '7bb9d03d535963577e2f84a5cb4bc601f6b82c31525ca4a801af81d75b357168',
  'public.write_studio_attempt_step_v1(uuid,uuid,integer,timestamptz,uuid,jsonb)': '3986e1fb99a351795de0c15b737d08aac4323cb3553dbf9fcba6269483c46509',
  'public.ensure_studio_plan_graph_v1(jsonb,jsonb,jsonb)': '7584ff38c368a09e0fa8a7ae67f0f33bc165a2555be9f718ba12e61f59098b58',
  'public.project_studio_plan_checkpoint_v1(uuid,uuid,uuid,integer,jsonb,boolean)': '3dbda5db8c2d54d4bcaebc96f2d1519270e0d9c790e1513fb7bce67e2ed21818',
  'public.note_studio_planner_step_outcome_v1(uuid,uuid,uuid,uuid,integer,uuid,text,jsonb,text,integer,uuid,timestamptz)': '8359f3dd5383969c01e017430612b2395ea6458a932bd6b6ecb673e4a81ecc2c',
  'public.load_studio_plan_checkpoint_v1(uuid,uuid,text)': '5f8c74157048b4b15a49a2eda096c6269715910afc9acf9a8c0b66f9a4d6751b',
  'public.reconcile_studio_task_snapshot_v1(uuid,text,integer,uuid,timestamptz,text,jsonb,jsonb)': 'e575f1011b89cb693795600d741311d2df46506619c1bfc57c52d76434051650',
  'public.advance_paris_repair_ledger_revision_v1()': 'f280e69f8bed86e24a96d7015031118173b078949ed21f37d1af8bdc6f62b883',
  'public.record_exact_paris_merge_receipt_v1(uuid,bigint,text,bigint,jsonb)': 'e769d5168f25c5454be160339545b3f3cebe42956c175dbcacfacb1ed44c985c',
});

const revisionTriggerFunction = 'public.advance_paris_repair_ledger_revision_v1()';
const checkpointFunctionBodies = Object.freeze({
  'public.claim_studio_run_step_atomic_v1(uuid,uuid,integer)': 'e2c96a54d7e6acebcb3a4ab77943bf814b02bf111f376cc894d4e7eb0128f08f',
  'public.reconcile_studio_task_snapshot_v1(uuid,text,integer,uuid,timestamptz,text,jsonb,jsonb)': '7bc406ccbb2dac6847572b6a310367e3251ca42ad4bdd4f6694e1c59495ca4f8',
  'public.bind_original_studio_task_v1(jsonb,jsonb)': '677f504afe89467525ba39a19cfc60ee9167da0bbf41aa7f41f10fd715d34f94',
  'public.project_studio_plan_checkpoint_v1(uuid,uuid,uuid,integer,jsonb,boolean)': 'c937b647f12a2a8f5f96d8eeba6a3aabd3e58d0c5f1d44c231db97715176d295',
  'public.claim_studio_run_step_atomic_v2(uuid,uuid,uuid,uuid,integer)': 'b4dd72218f0261cdbc38d19974febfa712bd046b93d925417e4a97c944a3b2cf',
  'public.load_studio_plan_checkpoint_v2(uuid,uuid,text)': '1d96052b75c7d3ba7205d72cca1450955175a80ca8a90306358d676cb2d1e067',
  'public.load_studio_plan_checkpoint_v1(uuid,uuid,text)': 'c5197caf23d8302f54c925333afdb3fb88d59f43c61448efc811e8c5532742bc',
  'public.project_studio_plan_checkpoint_v2(uuid,uuid,uuid,integer,integer,jsonb,boolean,jsonb)': 'f6b8a3072a250613e54840390031c1fa7c429eadc16848db0987e35589b58442',
});
const mergeFenceFunctionBodies = Object.freeze({
  'public.claim_exact_paris_merge_owner_v2(uuid,bigint,bigint,text,bigint,integer,text)': '52badd3aa729e5d25590530047101ac514dcc03c2588c673505a6098c96421ae',
  'public.record_exact_paris_merge_receipt_v2(uuid,bigint,bigint,text,bigint,integer,text,jsonb)': '356468ab30879b6722db6806bf799d8000cc4ae81e3980cebc6f6b7ba529a73c',
  'public.record_exact_paris_merge_receipt_v1(uuid,bigint,text,bigint,jsonb)': '5493dbe21bb4d893c505759bec612ac1d017e1d0a4a6bf83f4e8a2f9330f4cfb',
});
// The own-engine successor (20270103160000) replaces exactly one body:
// the approval function raises OWN_ENGINE_PROVIDER_CONFIRMATION_REQUIRED.
// Its ACL profile is unchanged from baseline, so it is not added to the
// exact-ACL maps; only the body pin moves, in this phase only.
const ownEngineFunctionBodies = Object.freeze({
  'public.approve_studio_task_atomic_v1(uuid,uuid)': '0bc42ffbb7864c870bd8281e452f9ca72a85d39e230b5860c64916a0ee6be8e0',
});
const mergeFenceNames="'claim_exact_paris_merge_owner_v2','record_exact_paris_merge_receipt_v2'";
const checkpointFunctionNames = [...new Set(Object.keys(checkpointFunctionBodies)
  .filter(signature => signature.includes('_v2('))
  .map(signature => signature.split('(')[0].split('.')[1]))];
const v2Names = checkpointFunctionNames.map(name => `'${name}'`).join(', ');

// These SQL builders choose one immutable phase, never accept either profile.
function buildParisSchemaQuery(phase) {
 const ownEngine = phase === 'own-engine';
 const mergeFence = ownEngine || phase === 'merge-fence';
 const checkpoint = ownEngine || phase === 'checkpoint' || mergeFence;
 const bodies = ownEngine ? {...expectedFunctions,...checkpointFunctionBodies,...mergeFenceFunctionBodies,...ownEngineFunctionBodies}
  : mergeFence ? {...expectedFunctions,...checkpointFunctionBodies,...mergeFenceFunctionBodies}
  : checkpoint ? {...expectedFunctions, ...checkpointFunctionBodies} : expectedFunctions;
 const signatures = Object.entries(bodies).map(([signature, hash]) =>
   `('${signature}','${hash}',${signature !== revisionTriggerFunction},${Object.hasOwn(checkpointFunctionBodies,signature)||Object.hasOwn(mergeFenceFunctionBodies,signature)})`).join(',\n');
 return `select jsonb_build_object(
  'functions', (select bool_and(coalesce(
    p.oid is not null and not p.prosecdef
      and p.proconfig = array['search_path=""']
      and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') = expected.body_sha
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')
      and not exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE')
      and (not expected.is_rpc or has_function_privilege('service_role',p.oid,'EXECUTE'))
      and (not expected.exact_acl or (
        exists (select 1 from aclexplode(p.proacl) a
          where a.grantee=to_regrole('service_role') and a.grantor=p.proowner
            and a.privilege_type='EXECUTE' and not a.is_grantable)
        and not exists (select 1 from aclexplode(p.proacl) a
          where a.grantee not in (p.proowner,to_regrole('service_role'))
             or a.grantor<>p.proowner or a.privilege_type<>'EXECUTE'
             or (a.grantee=to_regrole('service_role') and a.is_grantable))
      )),
    false)) from (values ${signatures}) expected(signature,body_sha,is_rpc,exact_acl)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature))
    and (select count(*)=${checkpoint ? '3' : '0'} from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in (${v2Names}))
    and (select count(*)=${mergeFence?'2':'0'} from pg_proc p
      join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in (${mergeFenceNames})),
  'columns', (select count(*)=5 from information_schema.columns where table_schema='public' and (
    (table_name='studio_runs' and column_name='checkpoint_version' and data_type='integer' and is_nullable='NO' and column_default='0')
    or (table_name='ai_tasks' and column_name='execution_token' and data_type='uuid')
    or (table_name='ai_tasks' and column_name='dispatch_recovery' and data_type='jsonb')
    or (table_name='ai_tasks' and column_name='dispatch_recovery_checked_at' and data_type='timestamp with time zone')
    or (table_name='paris_code_repairs' and column_name='ledger_revision' and data_type='bigint' and is_nullable='NO' and column_default='0'))),
  'ledger_trigger', (select count(*)=1 from pg_trigger
    where tgrelid=to_regclass('public.paris_code_repairs') and not tgisinternal
      and tgenabled='O' and tgtype=19 and tgnargs=0 and tgqual is null
      and tgname='advance_paris_repair_ledger_revision'
      and tgfoid=to_regprocedure('${revisionTriggerFunction}'))
) as paris_schema_state`;
}
export const parisSchemaQuery = buildParisSchemaQuery('baseline');
export const parisCheckpointSchemaQuery = buildParisSchemaQuery('checkpoint');
export const parisMergeFenceSchemaQuery = buildParisSchemaQuery('merge-fence');
export const parisOwnEngineSchemaQuery = buildParisSchemaQuery('own-engine');

export function requireParisSchema(state) {
  if (state?.functions !== true || state?.columns !== true || state?.ledger_trigger !== true) {
    throw Error('REVIEWED_MIGRATION_PARIS_SCHEMA_READBACK_FAILED');
  }
}

// Compare the exact pre/post definitions, not a count that could mask a
// changed tenant predicate. No table row content is read by this check.
export const parisPolicyQuery = `select coalesce(jsonb_agg(jsonb_build_object(
 'table', c.relname, 'enabled',c.relrowsecurity, 'forced',c.relforcerowsecurity,
 'policies',coalesce((select jsonb_agg(jsonb_build_object(
  'name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,'roles',p.polroles,
  'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polname)
  from pg_policy p where p.polrelid=c.oid),'[]'::jsonb)
) order by c.relname),'[]'::jsonb) as paris_policy_state from pg_class c
join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')
and c.relname in ('ai_approvals','ai_memory','ai_task_steps','ai_tasks','paris_code_repairs',
 'studio_run_events','studio_run_step_dependencies','studio_run_steps','studio_runs')`;

export function requireParisPolicyBaseline(before, after=before) {
 if (!Array.isArray(before) || before.length!==9 || before.some(row=>row.enabled!==true || !Array.isArray(row.policies)) ||
   JSON.stringify(before)!==JSON.stringify(after)) {
  throw Error('REVIEWED_MIGRATION_PARIS_POLICY_READBACK_FAILED');
 }
}
