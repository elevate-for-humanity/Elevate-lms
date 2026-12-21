-- Read-only companion to the credentialed SDK integration tests. Do not export
-- account identifiers or content. Count unmatched IDs instead of subtracting
-- table sizes, since archived accounts can still have a profile.
with current_users as (
  select id from auth.users where deleted_at is null
), access_rows as (
  select e.status, e.enrollment_state, e.access_status,
         e.access_granted_at is not null as granted,
         coalesce(e.paused_at,e.cancelled_at,e.revoked_at,e.suspended_at,e.refunded_at) is not null as held
  from public.program_enrollments e where e.enrollment_state in ('active','enrolled')
), groups as (
  select status, enrollment_state, access_status, granted, held, count(*) as n
  from access_rows group by 1,2,3,4,5
)
select (select count(*) from current_users) as users,
       (select count(*) from current_users u where not exists (
           select 1 from public.profiles p where p.id=u.id)) as missing_profiles,
       (select count(*) from public.profiles where role is null) as null_roles,
       (select count(*) from public.program_enrollments where enrollment_state in
           ('documents_complete','confirmed','orientation_complete')) as retired_states,
       (select count(*) from access_rows where not granted) as without_grant,
       (select count(*) from access_rows) as total,
       (select jsonb_agg(to_jsonb(g)) from groups g) as access_groups;
