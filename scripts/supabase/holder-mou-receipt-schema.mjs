// The administrative views rely on protected, version-scoped receipts.
export const holderMouReceiptMigration = Object.freeze({
  version: '20261207070400',
  name: 'scope_program_holder_mou_receipts',
  sha256: '8f05dfe63acf54f548f865d198f06236dbdfe6cd80b6f4f780fdfe6278806331',
});

// pg_get_expr may omit a redundant text cast when agreement_type already
// has type text. Allow only those two equivalent forms of the reviewed guard.
export const holderMouReceiptSchemaQuery = `select (
  exists (select 1 from pg_class c where c.oid = to_regclass('public.license_agreement_acceptances') and c.relrowsecurity)
  and not exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('public.license_agreement_acceptances')
    and (t.tgname = 'trg_sync_program_holder_mou_acceptance_v1' or
         t.tgfoid = to_regprocedure('public.sync_program_holder_mou_acceptance_v1()')))
  and (select count(*) = 3 from
    (values ('holder_mou_receipt_server_insert','a',false,true),
            ('holder_mou_receipt_server_update','w',true,true),
            ('holder_mou_receipt_server_delete','d',true,false))
      expected(name,command,needs_using,needs_check)
    join pg_policy p on p.polrelid = to_regclass('public.license_agreement_acceptances')
      and p.polname = expected.name and p.polcmd::text = expected.command and not p.polpermissive
    cross join lateral (select
      regexp_replace(pg_get_expr(p.polqual,p.polrelid),'[()[:space:]]','','g') as using_expr,
      regexp_replace(pg_get_expr(p.polwithcheck,p.polrelid),'[()[:space:]]','','g') as check_expr) expr
    cross join lateral (select array['agreement_typeISDISTINCTFROM''program_holder_mou''::text',
      'agreement_type::textISDISTINCTFROM''program_holder_mou''::text'] as allowed) policy
    where cardinality(p.polroles) = 2 and 'anon'::regrole::oid = any(p.polroles)
      and 'authenticated'::regrole::oid = any(p.polroles)
      and case when expected.needs_using then using_expr = any(policy.allowed) else using_expr is null end
      and case when expected.needs_check then check_expr = any(policy.allowed) else check_expr is null end)
) as holder_mou_receipts_protected`;
