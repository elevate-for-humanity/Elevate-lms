-- 20260910132613_align_relationship_proven_portal_roles: record of the migration applied to production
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

-- Align only accounts with authoritative active relationship records.
-- Preserve portal_type because it identifies the apprentice's barber/cosmetology track.
update public.profiles p
set role = 'apprentice',
    updated_at = now()
where p.role = 'student'
  and coalesce(p.is_active, true) = true
  and exists (
    select 1
    from public.apprentices a
    where a.user_id = p.id
      and a.status in ('active','approved','enrolled','in_progress')
  );

-- Synchronize legacy auth metadata only where the authoritative primary profile
-- and an active relationship record agree. Secondary user_roles are preserved.
update auth.users u
set raw_user_meta_data = jsonb_set(
      coalesce(u.raw_user_meta_data, '{}'::jsonb),
      '{role}',
      to_jsonb(p.role),
      true
    ),
    updated_at = now()
from public.profiles p
where p.id = u.id
  and coalesce(p.is_active, true) = true
  and (
    (
      p.role = 'program_holder'
      and exists (
        select 1 from public.program_holders ph
        where ph.user_id = p.id and ph.status in ('active','approved')
      )
    )
    or
    (
      p.role in ('apprentice','barber_apprentice','cosmetology_apprentice')
      and exists (
        select 1 from public.apprentices a
        where a.user_id = p.id
          and a.status in ('active','approved','enrolled','in_progress')
      )
    )
  )
  and coalesce(u.raw_user_meta_data->>'role','') is distinct from p.role;
