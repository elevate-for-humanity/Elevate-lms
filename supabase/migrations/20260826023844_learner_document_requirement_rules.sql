-- 20260826023844_learner_document_requirement_rules: record of the migration applied to production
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

-- Make learner document requirements and upload policy database-owned.
-- The application consumes this RPC for both rendering and upload validation,
-- so the onboarding and learner-workspace surfaces cannot drift apart.

alter table public.document_requirements
  add column if not exists role text,
  add column if not exists is_required boolean not null default true,
  add column if not exists instructions text,
  add column if not exists accepted_formats text[] not null default array['pdf', 'jpg', 'jpeg', 'png']::text[],
  add column if not exists max_file_size integer not null default 10485760,
  add column if not exists updated_at timestamptz not null default now();

insert into public.document_requirements (
  role,
  document_type,
  is_required,
  required,
  name,
  description,
  instructions,
  accepted_formats,
  max_file_size,
  due_stage
)
select seed.role,
       seed.document_type,
       true,
       true,
       seed.name,
       seed.description,
       seed.instructions,
       array['pdf', 'jpg', 'jpeg', 'png']::text[],
       10485760,
       'enrollment'
from (
  values
    ('student', 'identity', 'Government-issued photo ID', 'A clear, current government-issued photo ID.', 'Upload the front of a valid state ID, driver license, or passport.'),
    ('student', 'eligibility', 'Proof of address', 'A recent document confirming the learner current address.', 'Upload a current utility bill, lease, government notice, or comparable address evidence.'),
    ('student', 'funding', 'Funding or payment documentation', 'Evidence required for the learner approved funding or payment pathway.', 'Upload the voucher, award notice, payment confirmation, or other funding evidence requested by learner support.'),
    ('student', 'program', 'Learner intake confirmation', 'Program-specific intake or eligibility evidence.', 'Upload the completed intake confirmation or the program-specific evidence requested by learner support.')
) as seed(role, document_type, name, description, instructions)
where not exists (
  select 1
  from public.document_requirements existing
  where existing.program_id is null
    and existing.role = seed.role
    and existing.document_type = seed.document_type
);

create or replace function public.get_user_document_requirement_rules(
  p_user_id uuid,
  p_enrollment_id uuid default null
)
returns table(
  id uuid,
  enrollment_id uuid,
  requirement_type text,
  title text,
  description text,
  status text,
  evidence_url text,
  due_date date,
  priority text,
  completed_at timestamptz,
  accepted_formats text[],
  max_file_size integer,
  policy_configured boolean
)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  v_user_role text;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and auth.uid() is distinct from p_user_id
     and not exists (
       select 1
       from public.profiles staff_profile
       where staff_profile.id = auth.uid()
         and staff_profile.role in ('admin', 'super_admin', 'staff', 'org_admin')
     ) then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select profile.role
  into v_user_role
  from public.profiles profile
  where profile.id = p_user_id;

  return query
  select requirement.id,
         enrollment.id,
         requirement.requirement_type,
         requirement.title,
         requirement.description,
         requirement.status,
         coalesce(requirement.evidence_url, requirement.document_url),
         requirement.due_date,
         coalesce(requirement.priority, 'normal'),
         requirement.completed_at,
         rule.accepted_formats,
         rule.max_file_size,
         rule.id is not null
  from public.program_enrollments enrollment
  join public.enrollment_requirements requirement
    on requirement.enrollment_id = enrollment.id
  left join lateral (
    select configured.id,
           configured.accepted_formats,
           configured.max_file_size
    from public.document_requirements configured
    where configured.document_type = requirement.requirement_type
      and configured.role in (coalesce(v_user_role, 'student'), 'student')
      and (configured.program_id = enrollment.program_id or configured.program_id is null)
    order by
      (configured.program_id = enrollment.program_id) desc,
      (configured.role = coalesce(v_user_role, 'student')) desc,
      configured.updated_at desc nulls last,
      configured.created_at desc
    limit 1
  ) rule on true
  where (enrollment.user_id = p_user_id or enrollment.student_id = p_user_id)
    and (p_enrollment_id is null or enrollment.id = p_enrollment_id)
  order by enrollment.created_at desc, requirement.due_date nulls last, requirement.created_at;
end;
$function$;

revoke all on function public.get_user_document_requirement_rules(uuid, uuid)
from public, anon;
grant execute on function public.get_user_document_requirement_rules(uuid, uuid)
to authenticated, service_role;

comment on function public.get_user_document_requirement_rules(uuid, uuid) is
  'Returns enrollment-specific learner requirements and their database-owned upload rules for the learner or authorized staff.';
