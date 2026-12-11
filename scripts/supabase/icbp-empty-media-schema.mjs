// Exact installed bridge and both callers, including their original security boundaries.
export const icbpEmptyMediaMigration = Object.freeze({
  version: '20261210184933', name: 'guard_icbp_empty_media_release',
  sha256: 'b308d8136d2ba4f97f973dac5ea12f6a2357f5522bab0408140e5a44d4c765bc',
});
export const icbpEmptyMediaSchemaQuery = `select count(*)=3 and has_schema_privilege('service_role','rpc_private','usage') as icbp_empty_media_ready
 from (values
  ('rpc_private.icbp_empty_media_bridge(uuid,text,bigint,uuid,uuid,jsonb,uuid,jsonb)',false,'be449dad8a8da3cea87db052edbd408d'),
  ('public.ultimate_attach_lesson_media(uuid,jsonb,uuid,text,bigint)',true,'6e9e3dac4ec59a7c9c08f2c192fc1dde'),
  ('public.commit_ultimate_publication_core(jsonb,jsonb,uuid,uuid,jsonb)',false,'647902b56fb7b272932b1f95e185e03a')
 ) expected(signature,definer,body_digest)
 join pg_catalog.pg_proc p on p.oid=to_regprocedure(expected.signature)
 where p.prosecdef=expected.definer and md5(p.prosrc)=expected.body_digest
  and p.proconfig @> array['search_path=""']
  and (p.proname<>'icbp_empty_media_bridge' or p.proconfig @> array['lock_timeout=3s'])
  and has_function_privilege('service_role',p.oid,'execute')
  and not has_function_privilege('anon',p.oid,'execute')
  and not has_function_privilege('authenticated',p.oid,'execute')`;
