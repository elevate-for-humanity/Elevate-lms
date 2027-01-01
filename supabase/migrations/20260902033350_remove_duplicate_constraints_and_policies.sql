-- 20260902033350_remove_duplicate_constraints_and_policies: record of the migration applied to production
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

-- Remove later duplicate UNIQUE constraints while retaining one canonical
-- enforcement contract per column set. Then remove byte-for-byte duplicate RLS
-- policies while retaining the shortest stable policy identity. No access
-- predicate or uniqueness guarantee is weakened.

alter table public.application_checklist
  drop constraint if exists application_checklist_one_per_application;
alter table public.competencies
  drop constraint if exists uq_program_id_competency_key_20;
alter table public.courses
  drop constraint if exists unique_course_slug;
alter table public.curriculum_lessons
  drop constraint if exists uq_course_id_lesson_order_15,
  drop constraint if exists uq_course_id_lesson_slug_16;
alter table public.external_program_enrollments
  drop constraint if exists uq_user_id_program_slug_11;
alter table public.partner_enrollments
  drop constraint if exists uq_partner_id_student_id_program_id_8;
alter table public.two_factor_auth
  drop constraint if exists two_factor_auth_user_id_unique;

do $remove_exact_duplicate_policies$
declare
  duplicate_policy record;
begin
  for duplicate_policy in
    with ranked as (
      select
        schemaname,
        tablename,
        policyname,
        row_number() over (
          partition by schemaname, tablename, permissive, cmd, roles::text,
            coalesce(qual, ''), coalesce(with_check, '')
          order by length(policyname), policyname
        ) as keep_rank,
        count(*) over (
          partition by schemaname, tablename, permissive, cmd, roles::text,
            coalesce(qual, ''), coalesce(with_check, '')
        ) as duplicate_count
      from pg_policies
    )
    select schemaname, tablename, policyname
    from ranked
    where duplicate_count > 1 and keep_rank > 1
    order by schemaname, tablename, policyname
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      duplicate_policy.policyname,
      duplicate_policy.schemaname,
      duplicate_policy.tablename
    );
  end loop;
end
$remove_exact_duplicate_policies$;
