// Schema installation is independent of permission to resume or dispatch work.
export const capstoneRecoveryMigration = Object.freeze({
 version:'20261210182500',name:'guard_icbp_capstone_recovery',
 sha256:'8eba177bd5249059d9ed795ffbc5b507c3a6f33e239bf60dd106400982928eda',
});
export const capstoneRecoverySchemaQuery = `select (
 select count(*)=3 from (values
  ('public.guard_icbp_capstone_admission_v1()','62161eed481fc8d955a1ed6feb8d6379'),
  ('public.guard_icbp_capstone_handoff_v1()','c8b237b48854f09d9e0005789047fcac'),
  ('public.resume_icbp_capstone_pair_v1(uuid,uuid,uuid,uuid,text,text)','8d68f98a209ab2ebb5eb8d86ce391458')
 ) expected(signature,body_digest) join pg_catalog.pg_proc p on p.oid=to_regprocedure(expected.signature)
 where not p.prosecdef and md5(p.prosrc)=expected.body_digest
  and p.proconfig @> array['search_path=""']
  and (p.prorettype='trigger'::regtype or p.proconfig @> array['lock_timeout=3s'])
  and not has_function_privilege('anon',p.oid,'execute')
  and not has_function_privilege('authenticated',p.oid,'execute')
  and (p.prorettype='trigger'::regtype or has_function_privilege('service_role',p.oid,'execute'))
) and (
 select count(*)=2 from (values
  ('guard_icbp_capstone_admission_v1','140668ff6b4c676ca7a1d0dad02c5468'),
  ('guard_icbp_capstone_handoff_v1','91d63847cc4a70ff3ecbfac7e2c78aee')
 ) expected(name,definition_digest) join pg_catalog.pg_trigger t on t.tgname=expected.name
 where t.tgrelid=to_regclass('public.ultimate_build_jobs')
  and t.tgfoid=to_regprocedure('public.'||expected.name||'()')
  and not t.tgisinternal and t.tgenabled in ('O','A')
  and md5(replace(pg_catalog.pg_get_triggerdef(t.oid,true),'public.',''))=expected.definition_digest
) as icbp_capstone_recovery_ready`;
