-- Reconcile the admissions CRM projection in either delivery order. This migration
-- installs forward-only triggers; it never inserts a learner, lead, or enrollment.
set lock_timeout = '3s';
set statement_timeout = '90s';

create or replace function public.project_linked_enrollment_before_lead_write()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  learner uuid;
  enrollment uuid;
  linked_enrollment uuid;
begin
  if new.application_id is null then return new; end if;
  -- Lock each identity before checking eligibility. A concurrent link or
  -- activation either sees this lead or commits before this lookup.
  if tg_op = 'INSERT' or new.application_id is distinct from old.application_id then
    -- Only a newly linked lead can be invisible to the other transaction.
    -- A contended delivery returns 55P03 to the retryable admissions queue
    -- instead of waiting with a lead lock held in the reverse order.
    select a.enrollment_id into linked_enrollment from public.applications a
      where a.id = new.application_id for share nowait;
    if linked_enrollment is null then return new; end if;
    perform 1 from public.program_enrollments where id = linked_enrollment for share nowait;
  end if;

  select a.user_id, e.id into learner, enrollment
    from public.applications a
    join public.program_enrollments e on e.id = a.enrollment_id
    join public.programs p on p.id = e.program_id
    join public.profiles profile on profile.id = a.user_id
   where a.id = new.application_id
     and a.status in ('approved','enrolled') and a.revoked_at is null
     and a.duplicate_of_application_id is null
     and lower(btrim(a.email)) = lower(btrim(new.email))
     and a.user_id = coalesce(e.user_id,e.student_id)
     and (e.student_id is null or e.student_id = a.user_id)
     and (a.program_id = p.id or (a.program_id is null and a.program_slug = p.slug))
     and (nullif(a.program_slug,'') is null or a.program_slug = p.slug)
     and (nullif(e.program_slug,'') is null or e.program_slug = p.slug)
     and (nullif(new.program_slug,'') is null or new.program_slug = p.slug)
     and (new.profile_id is null or new.profile_id = a.user_id)
     and (new.enrollment_id is null or new.enrollment_id = e.id)
     and e.revoked_at is null and e.cancelled_at is null
     and e.status in ('active','enrolled','paused','completed','graduated')
     and coalesce(e.enrollment_state,'') not in ('withdrawn','cancelled','revoked','refunded');
  if found and (new.stage,new.status,new.profile_id,new.enrollment_id)
       is distinct from ('converted'::text,'won'::text,learner,enrollment) then
    new.updated_at := now();
    new.stage := 'converted';
    new.status := 'won';
    new.profile_id := learner;
    new.enrollment_id := enrollment;
  end if;
  return new;
end;
$$;

create or replace function public.refresh_linked_enrollment_crm()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
begin
  if tg_table_name = 'applications' then
    update public.crm_leads l set stage = l.stage
     where l.application_id = new.id
       and (l.stage <> 'converted' or l.status <> 'won' or l.profile_id is null or l.enrollment_id is null);
  else
    update public.crm_leads l set stage = l.stage
     from public.applications a
     where a.enrollment_id = new.id and l.application_id = a.id
       and (l.stage <> 'converted' or l.status <> 'won' or l.profile_id is null or l.enrollment_id is null);
  end if;
  return null;
end;
$$;

revoke all on function public.project_linked_enrollment_before_lead_write() from public, anon, authenticated;
revoke all on function public.refresh_linked_enrollment_crm() from public, anon, authenticated;

create trigger project_linked_enrollment_before_lead_write before insert or update of
  application_id, profile_id, enrollment_id, program_slug, email, stage, status
  on public.crm_leads for each row execute function public.project_linked_enrollment_before_lead_write();
create trigger project_linked_enrollment_after_application_write after insert or update of
  enrollment_id, status, program_id, program_slug, user_id, email, revoked_at, duplicate_of_application_id
  on public.applications for each row when (new.enrollment_id is not null and new.status in ('approved','enrolled'))
  execute function public.refresh_linked_enrollment_crm();
create trigger project_linked_enrollment_after_enrollment_write after update of
  user_id, student_id, program_id, program_slug, status, enrollment_state, revoked_at, cancelled_at
  on public.program_enrollments for each row execute function public.refresh_linked_enrollment_crm();
