-- 20260928232117_backfill_primary_program_holder_applicant_routes: record of the migration applied to production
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
    and lower(coalesce(php.role_in_program, 'owner')) = 'owner'
    and lower(coalesce(ph.status, '')) in ('active', 'approved')
  order by php.program_id, coalesce(php.is_primary, false) desc, php.created_at asc, php.id asc
)
insert into public.program_holder_students (
  program_holder_id, application_id, student_id, user_id, program_id,
  applicant_name, applicant_email, applicant_phone, status,
  application_status, label, created_at, updated_at
)
select
  po.program_holder_id, a.id, a.user_id, a.user_id, a.resolved_program_id,
  coalesce(nullif(a.full_name, ''), nullif(a.name, ''), trim(concat_ws(' ', a.first_name, a.last_name))),
  a.email, a.phone, 'applied', coalesce(nullif(a.status, ''), 'applied'),
  'Student application', coalesce(a.created_at, now()), now()
from application_programs a
join primary_owners po on po.program_id = a.resolved_program_id
where a.resolved_program_id is not null
on conflict (program_holder_id, application_id) where application_id is not null
do update set
  student_id = excluded.student_id,
  user_id = excluded.user_id,
  program_id = excluded.program_id,
  applicant_name = excluded.applicant_name,
  applicant_email = excluded.applicant_email,
  applicant_phone = excluded.applicant_phone,
  application_status = excluded.application_status,
  updated_at = now();

comment on function public.route_application_to_program_holder_v1()
is 'Routes each canonical application to exactly one approved or active primary training owner; coordinators do not receive the owner queue.';

comment on function public.sync_program_holder_assignment_applicants_v1()
is 'Backfills applicants only for the selected approved/active primary training owner.';
