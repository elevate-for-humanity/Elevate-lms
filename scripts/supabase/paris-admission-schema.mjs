// One immutable reviewed admission schema. Existing PARIS schema pins stay separate.
export const parisAdmissionMigration = Object.freeze({
  version: '20261215190000', name: 'paris_single_repair_admission',
  sha256: 'db2294ea1ea0b0b1a79d87a155b20c56a6c0fac0c9bf10bfae388ba57bdbf884',
});
export const parisAdmissionQaPrerequisites = Object.freeze([
  {"file":"20261014213500_paris_code_repair.sql","sha256":"a0aa4c6b80588124448496ad5fe5e2fcea5bd994834ed2ea5421dafce10ab0d8"},
  {"file":"20261014214500_paris_code_repair_bounded_retry.sql","sha256":"4f73d2c5eac3267634d38afdc96d4b9ce186b99ecf1ae17f4ccb2a3218743a38"},
  {"file":"20261125221500_paris_verified_github_app_recovery_retry.sql","sha256":"2768a7e6666539e10e1d7b38805556b7ac359ccdacbc11899c40e3e39ba64251"},
  {"file":"20261204115500_version_paris_repair_ledger.sql","sha256":"b471a62aea288888020994b4ef6acef7a629315480ecdbd079ef1be929703f39"}
]);
const expectedFunctions = Object.freeze([
  ["public.authorize_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,timestamp with time zone,text)","ee953b0a34d183d1a41380396f1bd30931d3b971d8151ddf88ff025ee8be1e4d","jsonb",["p_id","p_repair_id","p_authorizer_id","p_expected_revision","p_expected_attempt","p_expires_at","p_expected_main_sha"]],
  ["public.bind_paris_repair_dispatch_v1(uuid,uuid,bigint,integer,text,jsonb)","cc37a1665033fc2973f47cccf2edbbbf2236769e6db3ca276a91268a18251e39","boolean",["p_admission_id","p_nonce","p_run_id","p_run_attempt","p_sha","p_observation"]],
  ["public.check_paris_repair_admission_v1(uuid,uuid,uuid,bigint,integer,text)","58302c540f4790abad5390f416f144d0103666fc50d262663050825291321e26","jsonb",["p_repair_id","p_admission_id","p_nonce","p_run_id","p_run_attempt","p_sha"]],
  ["public.claim_paris_repair_dispatch_v1(uuid,bigint,integer,uuid,bigint,integer,jsonb)","acf31dd5f1af5c295e7dab8aac26d133f7b3f396609edd5cacff34976ea5af40","jsonb",["p_repair_id","p_expected_revision","p_expected_attempt","p_admission_id","p_monitor_run_id","p_monitor_run_attempt","p_source_evidence"]],
  ["public.claim_paris_repair_worker_v1(uuid,uuid,uuid,bigint,integer,text)","b8b762fa765b0b12293e3cc186603166281f3d47cfedcbafafed001a195f8be5","jsonb",["p_repair_id","p_admission_id","p_nonce","p_run_id","p_run_attempt","p_sha"]],
  ["public.load_open_paris_repair_admission_v1()","c90012a37ff8bd101ca1b8404c9aae5355cf2b02cced9107f0f0e44ea42f1f84","jsonb",[]],
  ["public.revoke_paris_repair_admission_v1(uuid,uuid)","bcb856dfffc3c6fd5f3533d67438ba9c5089a1ef4b8d63675376d91ba577b8e3","jsonb",["p_id","p_authorizer_id"]],
  ["public.settle_paris_repair_admission_v1(uuid,bigint,bigint)","8998df8d4e5181b8898527a355bd5da11b21cc250b5c9e8f69ef41f973e49ff8","boolean",["p_id","p_expected_revision","p_stopped_run_id"]]
]);
const expectedColumns = Object.freeze([
  ["id","uuid",true,null],
  ["repair_id","uuid",true,null],
  ["actor_id","uuid",true,null],
  ["authorized_by","uuid",true,null],
  ["authorized_at","timestamp with time zone",true,"statement_timestamp()"],
  ["expires_at","timestamp with time zone",true,null],
  ["expected_revision","bigint",true,null],
  ["expected_attempt","integer",true,null],
  ["expected_main_sha","text",true,null],
  ["source_snapshot","jsonb",true,null],
  ["source_evidence","jsonb",false,null],
  ["state","text",true,"'approved'::text"],
  ["revoked_at","timestamp with time zone",false,null],
  ["closed_at","timestamp with time zone",false,null],
  ["dispatch_nonce","uuid",true,"gen_random_uuid()"],
  ["dispatch_monitor_run_id","bigint",false,null],
  ["dispatch_monitor_run_attempt","integer",false,null],
  ["dispatched_at","timestamp with time zone",false,null],
  ["worker_run_id","bigint",false,null],
  ["worker_run_attempt","integer",false,null],
  ["worker_sha","text",false,null],
  ["observation","jsonb",false,null],
  ["updated_at","timestamp with time zone",true,"statement_timestamp()"]
]);
// PostgreSQL 18 catalogs NOT NULL separately; column checks below cover it on
// every supported version, so only the shared constraint kinds are pinned here.
const expectedConstraints = Object.freeze([
  ["paris_repair_admissions_actor_id_fkey","f","790edd392b338ef406ae4efcfbebb87f37b28230c1da05f7b9180a9760168b3d","auth.users"],
  ["paris_repair_admissions_authorized_by_fkey","f","ec8c2c50228f94f62dd2e950c3644592c6ce7b5a5627acf2594f42e621755bd0","auth.users"],
  ["paris_repair_admissions_check","c","6cd7b0718ee7fb9b6fc27f2844c55288fd91062920eef45a1b132460b709cc6d",null],
  ["paris_repair_admissions_check1","c","3e42f7d4365ed1df211a2ffe7c5baad8edff811866415b2509f1a316d35b87c0",null],
  ["paris_repair_admissions_check2","c","aed530076837ffcb699c2724b52560ef38d7f45cd389efdb47db9f64ce0c6f19",null],
  ["paris_repair_admissions_dispatch_nonce_key","u","4124f7efeb107edf89fd7d97dda968fc67967e9be639702c5551ee8862b31ed0",null],
  ["paris_repair_admissions_expected_attempt_check","c","440c50660e11804f24ca6262377533b7ee8b92b8f6d4748016e08dad4d26e88b",null],
  ["paris_repair_admissions_expected_main_sha_check","c","4e539f12ab60f90595d7cbe2fcb5d3635fca80fb6a0eb1fc1bcab53e9ffa72f3",null],
  ["paris_repair_admissions_expected_revision_check","c","6a79c82ad87c0051a394baf04abcd6ec01c82170298bff5a97c5da34ff636754",null],
  ["paris_repair_admissions_pkey","p","8c8464f42472e42ee190fc91ca8db79b5351d3a4609040516578d229c56f6fa5",null],
  ["paris_repair_admissions_repair_id_fkey","f","f37fc1e3bdd337f0bdad3edfd5e2e3d3eaef1e05b7bd38d7523f875013c4843f","public.paris_code_repairs"],
  ["paris_repair_admissions_state_check","c","6ed96e432d35795439713c826bb0981ae15cd41e42e2f83000e2d027783194e1",null]
]);
const expectedIndexes = Object.freeze([
  ["paris_code_repairs_one_active","8f35f335d1848316127d20375b7c6fd5007ab8c101b7a2e0d9fa788b6b708db5"],
  ["paris_repair_admissions_one_dispatch_per_attempt","5539deb9b643e59f2bf0fe4b9968b4d0d8f5aa4416d8a78fce322104c0f5b559"],
  ["paris_repair_admissions_one_open","648463614dc6c234a4c4f9da413078219bcc5faec09471c3492b211f19b3393c"]
]);
const literal = value => value === null ? 'null' : "'" + String(value).replaceAll("'", "''") + "'";
const functionRows = expectedFunctions.map(([signature,hash,returns,args]) =>
  '(' + [literal(signature),literal(hash),literal(returns),'array['+args.map(literal).join(',')+']::text[]'].join(',') + ')').join(',');
const functionNames = expectedFunctions.map(([signature]) => literal(signature.split('(')[0].split('.')[1])).join(',');
const columnRows = expectedColumns.map(([name,type,notNull,defaultValue]) =>
  '('+[literal(name),literal(type),String(notNull),literal(defaultValue)].join(',')+')').join(',');
const constraintRows = expectedConstraints.map(row => '('+row.map(literal).join(',')+')').join(',');
const indexRows = expectedIndexes.map(row => '('+row.map(literal).join(',')+')').join(',');
const dependencyColumns = {
  'auth.users': ['id'],
  'public.profiles': ['id','role'],
  'public.paris_autopilot_policy': ['id','actor_id','enabled'],
  'public.paris_code_repairs': ['id','actor_id','fingerprint','goal','status','candidate','source_job_id','workflow_run_id','release_sha','verification','error_code','dispatched_at','updated_at','attempt_count','attempt_history','ledger_revision'],
  'public.ultimate_build_jobs': ['id','build_id','job_type','status','monitor','created_at'],
  'public.ultimate_course_builds': ['id','status','profile'],
};
const dependencyRows = Object.entries(dependencyColumns).flatMap(([table,columns]) =>
  columns.map(column=>'('+literal(table)+','+literal(column)+')')).join(',');

// Catalog-only reads work without granting a metadata reader access to any
// repair, approval, student or financial row.
export const parisAdmissionSchemaQuery = `select jsonb_build_object(
  'table', coalesce((select c.relkind='r' and c.relrowsecurity and not c.relforcerowsecurity
    and not exists(select 1 from pg_policy where polrelid=c.oid)
    and not exists(select 1 from pg_trigger where tgrelid=c.oid and not tgisinternal)
    and not has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    and (select count(*)=3 from aclexplode(c.relacl) a where a.grantee=to_regrole('service_role')
      and a.grantor=c.relowner and a.privilege_type in ('SELECT','INSERT','UPDATE') and not a.is_grantable)
    and not exists(select 1 from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
      where a.grantee not in (c.relowner,to_regrole('service_role')) or a.grantor<>c.relowner
        or (a.grantee=to_regrole('service_role') and (a.is_grantable or a.privilege_type not in ('SELECT','INSERT','UPDATE'))))
    from pg_class c where c.oid=to_regclass('public.paris_repair_admissions')),false),
  'functions', (select bool_and(coalesce(p.oid is not null and not p.prosecdef and not p.proisstrict
      and not p.proretset and p.pronargdefaults=0 and p.provolatile='v'
      and p.proconfig=array['search_path=""']
      and p.prorettype=to_regtype(expected.return_type)
      and coalesce(p.proargnames,array[]::text[])=expected.arg_names
      and encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=expected.body_sha
      and has_function_privilege('service_role',p.oid,'EXECUTE')
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')
      and exists(select 1 from aclexplode(p.proacl) a where a.grantee=to_regrole('service_role')
        and a.grantor=p.proowner and a.privilege_type='EXECUTE' and not a.is_grantable)
      and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee not in (p.proowner,to_regrole('service_role')) or a.grantor<>p.proowner
          or a.privilege_type<>'EXECUTE' or (a.grantee=to_regrole('service_role') and a.is_grantable)),false))
    from (values ${functionRows}) expected(signature,body_sha,return_type,arg_names)
    left join pg_proc p on p.oid=to_regprocedure(expected.signature))
    and (select count(*)=${expectedFunctions.length} from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname in (${functionNames})),
  'columns', (select bool_and(coalesce(a.attnum is not null and not a.attisdropped
      and format_type(a.atttypid,a.atttypmod)=expected.type and a.attnotnull=expected.not_null
      and a.attidentity='' and a.attgenerated=''
      and pg_get_expr(d.adbin,d.adrelid) is not distinct from expected.default_value,false))
    from (values ${columnRows}) expected(name,type,not_null,default_value)
    left join pg_attribute a on a.attrelid=to_regclass('public.paris_repair_admissions') and a.attname=expected.name
    left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum)
    and (select count(*)=${expectedColumns.length} from pg_attribute
      where attrelid=to_regclass('public.paris_repair_admissions') and attnum>0 and not attisdropped),
  'constraints', (select bool_and(coalesce(c.oid is not null and c.contype::text=expected.type
      and c.convalidated and not c.condeferrable and not c.condeferred
      and (expected.foreign_table is null or c.confrelid=to_regclass(expected.foreign_table))
      and encode(sha256(convert_to(replace(pg_get_constraintdef(c.oid),'public.',''),'UTF8')),'hex')=expected.definition_sha,false))
    from (values ${constraintRows}) expected(name,type,definition_sha,foreign_table)
    left join pg_constraint c on c.conrelid=to_regclass('public.paris_repair_admissions') and c.conname=expected.name)
    and (select count(*)=${expectedConstraints.length} from pg_constraint
      where conrelid=to_regclass('public.paris_repair_admissions') and contype<>'n'),
  'indexes', (select bool_and(coalesce(i.indexrelid is not null and i.indisunique and i.indisvalid and i.indisready
      and i.indrelid=to_regclass(case when expected.name='paris_code_repairs_one_active'
        then 'public.paris_code_repairs' else 'public.paris_repair_admissions' end)
      and encode(sha256(convert_to(pg_get_indexdef(i.indexrelid),'UTF8')),'hex')=expected.definition_sha,false))
    from (values ${indexRows}) expected(name,definition_sha)
    left join pg_index i on i.indexrelid=to_regclass('public.'||expected.name)),
  'dependencies', (select bool_and(coalesce(a.attnum>0 and not a.attisdropped,false))
    from (values ${dependencyRows}) expected(table_name,column_name)
    left join pg_attribute a on a.attrelid=to_regclass(expected.table_name) and a.attname=expected.column_name)
) as paris_admission_schema_state`;

export function requireParisAdmissionSchema(state) {
  if (['table','functions','columns','constraints','indexes','dependencies'].some(key=>state?.[key]!==true)) {
    throw Error('REVIEWED_MIGRATION_PARIS_ADMISSION_SCHEMA_READBACK_FAILED');
  }
}
