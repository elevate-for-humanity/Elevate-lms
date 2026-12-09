export const hostShopOrientationMigration = Object.freeze({
  version: '20261209103811', name: 'atomic_host_shop_orientation_receipt',
  sha256: 'f98623bf0f7ad542624c756329f537e3db4a7bbf4826872f0a936ace73f16d7c',
});
export const hostShopOrientationSchemaQuery = `select jsonb_build_object(
  'table',to_regclass('public.host_shop_orientation_receipts') is not null,
  'rls',coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.host_shop_orientation_receipts')),false),
  'function',to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)') is not null,
  'invoker',coalesce((select not prosecdef from pg_proc where oid=to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)')),false),
  'body',coalesce((select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='f5e0af61333acce11c875bcacca3ba6e71d930e45bd95dda607b4431540a4c9d'
    from pg_proc where oid=to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)')),false),
  'private_function',case when to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)') is null then false else
    not has_function_privilege('anon','public.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE') and
    not has_function_privilege('authenticated','public.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE') and
    has_function_privilege('service_role','public.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE') end,
  'private_table',case when to_regclass('public.host_shop_orientation_receipts') is null then false else
    not has_table_privilege('anon','public.host_shop_orientation_receipts','SELECT,INSERT,UPDATE,DELETE') and
    not has_table_privilege('authenticated','public.host_shop_orientation_receipts','SELECT,INSERT,UPDATE,DELETE') end
) as host_shop_orientation_state`;
export function requireHostShopOrientationSchema(state) {
  if (!state || ['table','rls','function','invoker','body','private_function','private_table'].some(key => state[key] !== true))
    throw Error('HOST_SHOP_ORIENTATION_SCHEMA_READBACK_FAILED');
}
