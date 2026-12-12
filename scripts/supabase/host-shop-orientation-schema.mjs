export const hostShopOrientationMigration = Object.freeze({
  version: '20261209103811', name: 'atomic_host_shop_orientation_receipt',
  sha256: 'b4ef72cd830496ae016b088e23de8cb2a396feaba24cef1772ae1e73c9b20b12',
});
export const hostShopOrientationSchemaQuery = `select jsonb_build_object(
  'table',to_regclass('public.host_shop_orientation_receipts') is not null,
  'rls',coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.host_shop_orientation_receipts')),false),
  'function',to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)') is not null,
  'invoker',coalesce((select not prosecdef from pg_proc where oid=to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)')),false),
  'body',coalesce((select encode(sha256(convert_to(prosrc,'UTF8')),'hex')='edb0c14778137d6ed477e7394b2385af39b4bd4bb365d9fbfd6c9636a6a92dc4'
    from pg_proc where oid=to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)')),false),
  'private_function',case when to_regprocedure('public.complete_host_shop_orientation(uuid,uuid,text,text,text)') is null then false else
    not has_function_privilege('anon','public.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE') and
    not has_function_privilege('authenticated','public.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE') and
    has_function_privilege('service_role','public.complete_host_shop_orientation(uuid,uuid,text,text,text)','EXECUTE') end,
  'private_table',case when to_regclass('public.host_shop_orientation_receipts') is null then false else
    not has_table_privilege('anon','public.host_shop_orientation_receipts','SELECT,INSERT,UPDATE,DELETE') and
    not has_table_privilege('authenticated','public.host_shop_orientation_receipts','SELECT,INSERT,UPDATE,DELETE') end,
  'signature_identity',coalesce((select indisunique from pg_index where indexrelid=to_regclass('public.onboarding_signatures_id_unique')),false),
  'cycle',coalesce((select is_nullable='NO' from information_schema.columns where table_schema='public' and table_name='host_shop_orientation_receipts' and column_name='certification_cycle'),false),
  'retention',coalesce((select count(*)=2 from pg_constraint c
    join lateral unnest(c.conkey) key(attnum) on true
    join pg_attribute a on a.attrelid=c.conrelid and a.attnum=key.attnum
    where c.conrelid=to_regclass('public.host_shop_orientation_receipts') and c.contype='f'
      and a.attname in ('signer_user_id','signature_id') and c.confdeltype='n'),false),
  'writer_locks',coalesce((select count(*)=4 from pg_trigger where tgrelid in (
    to_regclass('public.partner_documents'),to_regclass('public.partner_program_access'),
    to_regclass('public.apprentice_placements'),to_regclass('public.shops'))
    and tgname in ('lock_partner_documents_for_orientation','lock_partner_program_access_for_orientation',
      'lock_apprentice_placements_for_orientation','lock_shops_for_orientation') and not tgisinternal),false)
) as host_shop_orientation_state`;
export function requireHostShopOrientationSchema(state) {
  if (!state || ['table','rls','function','invoker','body','private_function','private_table','signature_identity','cycle','retention','writer_locks'].some(key => state[key] !== true))
    throw Error('REVIEWED_MIGRATION_HOST_SHOP_ORIENTATION_SCHEMA_READBACK_FAILED');
}
