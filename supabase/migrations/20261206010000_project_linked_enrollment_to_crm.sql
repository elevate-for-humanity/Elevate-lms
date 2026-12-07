-- Keep admissions leads consistent on future writes. No enrollment is modified.
set lock_timeout = '3s';
set statement_timeout = '90s';

-- Email is the admissions writer's unique key, including concurrent deliveries
-- with different casing. Existing blank addresses cannot identify a lead.
create unique index crm_leads_normalized_email_uidx on public.crm_leads
  (lower(btrim(email))) where nullif(btrim(email), '') is not null;
-- Workers use equality on the normalized key. The index above has already
-- established that normalizing historical contacts cannot merge identities.
update public.crm_leads set email = lower(btrim(email))
 where email is distinct from lower(btrim(email)) and nullif(btrim(email), '') is not null;
-- Reuse the foreign-key index already present in production.
create index if not exists idx_fk_applications_4997f7095e60 on public.applications (enrollment_id);

-- Public intake can start an application, but only the existing privileged
-- admissions writers may record a decision or attach an enrollment/duplicate.
-- The separate admin_all and service_role_all policies retain their authority.
alter policy public_insert on public.applications with check (
  email is not null and length(email) <= 255
  and email ~* '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$'
  and status in ('submitted', 'pending_funding', 'pending_admin_review', 'pending_workone')
  and enrollment_id is null and duplicate_of_application_id is null
);

-- Only the canonical application, learner and program can supply a conversion.
-- This helper has no public execute permission and does not change any record.
create function public.verified_admissions_crm_enrollment(target_application uuid)
returns table (canonical_application uuid, learner uuid, enrollment uuid, program uuid, slug text, email text)
language sql stable security invoker set search_path = pg_catalog as $$
  select a.id, a.user_id, e.id, p.id, p.slug, lower(btrim(a.email))
  from public.applications request
  join public.applications a on a.id = coalesce(request.duplicate_of_application_id, request.id)
  join public.program_enrollments e on e.id = a.enrollment_id
  join public.programs p on p.id = e.program_id
  join public.profiles profile on profile.id = a.user_id
  where request.id = target_application
    and (request.id = a.id or (request.duplicate_of_application_id = a.id
      and request.enrollment_id is null and request.revoked_at is null
      and request.user_id = a.user_id and lower(btrim(request.email)) = lower(btrim(a.email))
      and (request.program_id is null or request.program_id = p.id)
      and (nullif(request.program_slug, '') is null or request.program_slug = p.slug)))
    and a.status in ('approved', 'enrolled')
    and a.revoked_at is null and a.duplicate_of_application_id is null
    and nullif(btrim(a.email), '') is not null
    and lower(btrim(profile.email)) = lower(btrim(a.email))
    and a.user_id = coalesce(e.user_id, e.student_id)
    and (e.student_id is null or e.student_id = a.user_id)
    and (a.program_id = p.id or (a.program_id is null and a.program_slug = p.slug))
    and (nullif(a.program_slug, '') is null or a.program_slug = p.slug)
    and (nullif(e.program_slug, '') is null or e.program_slug = p.slug)
    and e.revoked_at is null and e.cancelled_at is null
    and e.status in ('active', 'enrolled', 'paused', 'completed', 'graduated')
    and coalesce(e.enrollment_state, '') not in ('withdrawn', 'cancelled', 'revoked', 'refunded');
$$;

create or replace function public.project_linked_enrollment_before_lead_write()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  linked_enrollment uuid;
  verified record;
begin
  if tg_op = 'INSERT' or new.email is distinct from old.email then
    new.email := lower(btrim(new.email));
  end if;
  if new.application_id is null then return new; end if;
  if tg_op = 'UPDATE' and old.application_id is not null
     and old.application_id is distinct from new.application_id then
    -- The intake worker may have read the prior application before approval.
    -- Serialize against that approval and require a fresh ownership decision.
    select a.enrollment_id into linked_enrollment from public.applications a
      where a.id = old.application_id for share nowait;
    if linked_enrollment is not null then
      raise exception using errcode = '40001', message = 'The prior application has an enrollment. Reload CRM ownership before retrying.';
    end if;
  end if;
  if tg_op = 'INSERT' or new.application_id is distinct from old.application_id then
    -- A concurrent update either sees this lead or causes a retry instead of
    -- waiting while holding the locks in the opposite order.
    select a.enrollment_id into linked_enrollment from public.applications a
      where a.id = new.application_id for share nowait;
    perform 1 from public.program_enrollments where id = linked_enrollment for share nowait;
  end if;
  select * into verified from public.verified_admissions_crm_enrollment(new.application_id);
  if not found then return new; end if;
  -- A child record can supply only an explicitly declared duplicate, never a
  -- distinct application. Require corroborating identity on the lead itself.
  if new.application_id <> verified.canonical_application then
    if new.enrollment_id is not null or new.profile_id is distinct from verified.learner
       or new.program_slug is distinct from verified.slug or lower(btrim(new.email)) is distinct from verified.email
       or new.stage in ('converted', 'lost') or new.status in ('won', 'lost', 'closed')
       or exists (select 1 from public.crm_leads other where other.application_id = verified.canonical_application
                     and other.id is distinct from new.id) then return new; end if;
    perform 1 from public.applications where id = verified.canonical_application for share nowait;
    perform 1 from public.program_enrollments where id = verified.enrollment for share nowait;
    -- Re-read after acquiring both locks; a concurrent correction may have changed the canonical relationship.
    select * into verified from public.verified_admissions_crm_enrollment(new.application_id)
     where canonical_application = verified.canonical_application and enrollment = verified.enrollment;
    if not found then return new; end if;
    new.application_id := verified.canonical_application;
  end if;
  if lower(btrim(new.email)) = verified.email
     and (nullif(new.program_slug, '') is null or new.program_slug = verified.slug)
     and (new.profile_id is null or new.profile_id = verified.learner)
     and (new.enrollment_id is null or new.enrollment_id = verified.enrollment)
     and (new.stage, new.status, new.profile_id, new.enrollment_id, new.program_slug)
       is distinct from ('converted'::text, 'won'::text, verified.learner, verified.enrollment, verified.slug) then
    new.updated_at := now();
    new.stage := 'converted';
    new.status := 'won';
    new.profile_id := verified.learner;
    new.enrollment_id := verified.enrollment;
    new.program_slug := verified.slug;
  end if;
  return new;
end;
$$;

create or replace function public.refresh_linked_enrollment_crm()
returns trigger language plpgsql security definer set search_path = pg_catalog as $$
declare
  application_key uuid;
  enrollment_key uuid;
  previous_enrollment uuid;
  app record;
  verified record;
begin
  if tg_table_name = 'applications' then
    application_key := coalesce(new.duplicate_of_application_id, new.id);
    if tg_op = 'UPDATE' and new.duplicate_of_application_id is null and old.enrollment_id is distinct from new.enrollment_id then
      previous_enrollment := old.enrollment_id;
    end if;
  else
    enrollment_key := new.id;
  end if;
  for app in select a.* from public.applications a
             where a.id = application_key or a.enrollment_id = enrollment_key
             order by a.id for share nowait
  loop
    perform 1 from public.program_enrollments where id = app.enrollment_id for share nowait;
    select * into verified from public.verified_admissions_crm_enrollment(app.id);
    if not found then continue; end if;

    -- Intake may never deliver. Create a lead only when no existing row owns
    -- the application, enrollment or normalized email. Do not take a lead
    -- away from another application, including another program for this user.
    insert into public.crm_leads (full_name, email, phone, source, program_slug,
        application_id, owner_user_id, profile_id, enrollment_id, stage, status)
      select btrim(concat_ws(' ', app.first_name, app.last_name)), verified.email, app.phone,
             coalesce(nullif(app.source, ''), 'website'), verified.slug, app.id, app.advisor_assigned,
             verified.learner, verified.enrollment, 'converted', 'won'
      where not exists (select 1 from public.crm_leads l where l.application_id = app.id
          or l.enrollment_id = verified.enrollment or lower(btrim(l.email)) = verified.email)
      on conflict do nothing;

    -- A corrected enrollment may replace only the former authoritative link
    -- on this same application, for the same learner and the same program.
    update public.crm_leads l set application_id = app.id, profile_id = verified.learner,
      enrollment_id = verified.enrollment, program_slug = verified.slug, stage = 'converted', status = 'won', updated_at = now()
    where lower(btrim(l.email)) = verified.email
      and (l.application_id = app.id or (
        not exists (select 1 from public.crm_leads other where other.application_id = app.id and other.id <> l.id)
        and ((l.application_id is null and (l.profile_id = verified.learner or l.enrollment_id = verified.enrollment))
          or (l.enrollment_id is null and l.profile_id = verified.learner and l.program_slug = verified.slug
            and l.stage not in ('converted', 'lost') and l.status not in ('won', 'lost', 'closed')
            and exists (select 1 from public.verified_admissions_crm_enrollment(l.application_id) child
                        where child.canonical_application = app.id)))))
      and (l.profile_id is null or l.profile_id = verified.learner)
      and (nullif(l.program_slug, '') is null or l.program_slug = verified.slug)
      and (l.enrollment_id is null or l.enrollment_id = verified.enrollment
        or (l.application_id = app.id and l.enrollment_id = previous_enrollment and exists (
          select 1 from public.program_enrollments prior where prior.id = previous_enrollment
            and prior.program_id = verified.program and coalesce(prior.user_id, prior.student_id) = verified.learner
            and (prior.student_id is null or prior.student_id = verified.learner))))
      and (l.application_id, l.profile_id, l.enrollment_id, l.program_slug, l.stage, l.status) is distinct from
          (app.id, verified.learner, verified.enrollment, verified.slug, 'converted'::text, 'won'::text);
  end loop;
  return null;
end;
$$;

revoke all on function public.verified_admissions_crm_enrollment(uuid) from public, anon, authenticated;
revoke all on function public.project_linked_enrollment_before_lead_write() from public, anon, authenticated;
revoke all on function public.refresh_linked_enrollment_crm() from public, anon, authenticated;

create trigger project_linked_enrollment_before_lead_write before insert or update of
  application_id, profile_id, enrollment_id, program_slug, email, stage, status
  on public.crm_leads for each row execute function public.project_linked_enrollment_before_lead_write();
create trigger project_linked_enrollment_after_application_write after insert or update of
  enrollment_id, status, program_id, program_slug, user_id, email, revoked_at, duplicate_of_application_id
  on public.applications for each row when ((new.enrollment_id is not null and new.status in ('approved','enrolled'))
    or (new.duplicate_of_application_id is not null and new.enrollment_id is null))
  execute function public.refresh_linked_enrollment_crm();
create trigger project_linked_enrollment_after_enrollment_write after update of
  user_id, student_id, program_id, program_slug, status, enrollment_state, revoked_at, cancelled_at
  on public.program_enrollments for each row when (
    (old.user_id, old.student_id, old.program_id, old.program_slug, old.status, old.enrollment_state, old.revoked_at, old.cancelled_at)
    is distinct from (new.user_id, new.student_id, new.program_id, new.program_slug, new.status, new.enrollment_state, new.revoked_at, new.cancelled_at))
  execute function public.refresh_linked_enrollment_crm();
