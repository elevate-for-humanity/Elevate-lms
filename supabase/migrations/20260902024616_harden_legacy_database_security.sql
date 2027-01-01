-- 20260902024616_harden_legacy_database_security: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- Make the service-only boundary explicit for internal authorities and remove
-- an unnecessary SECURITY DEFINER execution context from the learner document
-- requirements RPC. Existing RLS policies on the source tables already permit
-- learners to read their own rows and privileged staff to read authorized rows.

alter function public.get_user_document_requirement_rules(uuid, uuid)
  security invoker;

revoke all on function public.get_user_document_requirement_rules(uuid, uuid) from public, anon;
grant execute on function public.get_user_document_requirement_rules(uuid, uuid) to authenticated, service_role;

do $policy$
declare
  table_name text;
begin
  foreach table_name in array array[
    '_migrations',
    'apprenticeship_program_aliases',
    'apprenticeship_rti_requirements',
    'apprenticeship_standard_competencies',
    'apprenticeship_standard_versions',
    'apprenticeship_wage_milestones',
    'automation_followups',
    'implementation_orders',
    'plans',
    'platform_usage_events'
  ]
  loop
    execute format('drop policy if exists service_only_explicit_deny on public.%I', table_name);
    execute format(
      'create policy service_only_explicit_deny on public.%I as restrictive for all to anon, authenticated using (false) with check (false)',
      table_name
    );
  end loop;
end
$policy$;

comment on function public.get_user_document_requirement_rules(uuid, uuid) is
  'Returns document requirements through caller RLS; authenticated users may read their own rows and authorized staff may read permitted learners.';
