-- 20260928232353_reconcile_all_training_provider_applicant_routes: record of the migration applied to production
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

-- Reconcile current applicant projections to the one selected primary owner.
with application_programs as (
  select a.*,
    coalesce(
      a.program_id,
      (
        select p.id
        from public.programs p
        where p.slug = coalesce(nullif(a.program_slug, ''), nullif(a.pathway_slug, ''))
           or lower(p.title) = lower(coalesce(nullif(a.program_name, ''), nullif(a.program_interest, '')))
        order by coalesce(p.is_active, true) desc, p.created_at asc
        limit 1
      )
    ) as resolved_program_id
  from public.applications a
),
primary_owners as (
  select distinct on (php.program_id)
    php.program_id,
    php.program_holder_id
  from public.program_holder_programs php
  join public.program_holders ph on ph.id = php.program_holder_id
  where coalesce(php.status, 'active') = 'active'
    and lower(coalesce(php.role_in_program, 'owner')) in ('owner', 'primary', 'training_provider')
    and lower(coalesce(ph.status, '')) in ('active', 'approved')
  order by php.program_id, coalesce(php.is_primary, false) desc, php.created_at asc, php.id asc
)
update public.program_holder_students phs
set status = 'routing_replaced',
    updated_at = now()
from application_programs a, primary_owners po
where phs.application_id = a.id
  and po.program_id = a.resolved_program_id
  and phs.program_holder_id <> po.program_holder_id
  and lower(coalesce(phs.status, 'applied')) in ('applied', 'applicant', 'pending', 'inactive', 'removed');
