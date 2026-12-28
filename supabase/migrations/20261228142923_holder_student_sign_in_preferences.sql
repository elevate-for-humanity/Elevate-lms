-- Explicit, channel-specific consent; existing enrollment and delivery preferences remain unchanged.
alter table public.notification_preferences
  add column if not exists email_student_sign_in boolean not null default false,
  add column if not exists sms_student_sign_in boolean not null default false,
  add column if not exists student_sign_in_opted_at timestamptz;

-- Internal worker only: auth.users is the actual sign-in authority, unlike
-- profile timestamps. The function scopes all data before returning it.
create or replace function public.holder_student_sign_in_candidates()
returns table(holder_id uuid, recipient_id uuid, learner_id uuid, student_name text, sign_in_at timestamptz, email text, phone text, email_enabled boolean, sms_enabled boolean)
language sql stable security definer set search_path='' as $$
  select distinct h.id, hp.id, student.id, coalesce(student.full_name,'Student'), u.last_sign_in_at,
    hp.email, pref.sms_phone, pref.email_student_sign_in, pref.sms_student_sign_in
  from public.program_holders h
  join public.profiles hp on hp.id=h.user_id and hp.role in ('program_holder','programholder','site_coordinator') and hp.is_active=true and coalesce(hp.suspended,false)=false
  join public.notification_preferences pref on pref.user_id=hp.id
  join public.program_enrollments pe on pe.program_holder_id=h.id
  join public.profiles student on student.id=coalesce(pe.user_id,pe.student_id)
    and student.role in ('student','learner','apprentice')
  join auth.users u on u.id=student.id
  where h.status='active'
    and pe.status in ('active','enrolled','in_progress','confirmed')
    and pe.revoked_at is null and pe.suspended_at is null and pe.cancelled_at is null
    and (pe.user_id is null or pe.student_id is null or pe.user_id=pe.student_id)
    and (pref.email_student_sign_in or pref.sms_student_sign_in)
    and pref.student_sign_in_opted_at is not null
    and u.last_sign_in_at >= pref.student_sign_in_opted_at
    and u.last_sign_in_at > now()-interval '15 minutes'
    and coalesce(u.email,'') not like '%@qa.invalid';
$$;
revoke all on function public.holder_student_sign_in_candidates() from public,anon,authenticated;
grant execute on function public.holder_student_sign_in_candidates() to service_role;
