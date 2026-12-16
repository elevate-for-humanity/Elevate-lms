-- Shell audit 2026-12-12: phone/mail/Dev Studio real engines.
-- Additive only. No existing rows are deleted; the one data write is the
-- owner-directed alert destination (Elizabeth, 2026-12-03: voicemail and
-- interoffice email alerts go to 317-314-3757, read from her setting).

-- P3/M1: push subscriptions carry the app/origin/scope they registered from,
-- so a call-wake reaches only the phone app, mail alerts only Elevate Mail,
-- and student alerts only Admin/LMS. Legacy rows backfill to 'unknown' and
-- are excluded from app-scoped sends until the device re-registers.
alter table public.push_subscriptions
  add column if not exists app text not null default 'unknown',
  add column if not exists origin text,
  add column if not exists scope text;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'push_subscriptions_app_check'
      and conrelid = 'public.push_subscriptions'::regclass
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_app_check
      check (app in ('admin','lms','marketing','mail','phone','dev-studio','unknown'));
  end if;
end $$;
create index if not exists push_subscriptions_user_app_active_idx
  on public.push_subscriptions (user_id, app, active);

-- P1/P4: PBX apply pipeline. Every dashboard save that changes live phone
-- behavior records an apply job; the PBX appliers (repair-paris-settings.py,
-- apply-voicemail-greetings.py) write back the terminal state, and
-- phone_systems carries the last applied revision so the UI can show
-- saved-vs-applied divergence instead of claiming success.
alter table public.phone_systems
  add column if not exists applied_revision text,
  add column if not exists applied_at timestamptz,
  add column if not exists apply_status text not null default 'never_applied',
  add column if not exists apply_error text;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'phone_systems_apply_status_check'
      and conrelid = 'public.phone_systems'::regclass
  ) then
    alter table public.phone_systems
      add constraint phone_systems_apply_status_check
      check (apply_status in ('never_applied','pending','dispatched','applied','failed'));
  end if;
end $$;

create table if not exists public.phone_config_apply_jobs (
  id uuid primary key default gen_random_uuid(),
  phone_system_id uuid not null references public.phone_systems(id) on delete cascade,
  kind text not null check (kind in ('settings','menu','voicemail_greeting','destination')),
  status text not null default 'pending'
    check (status in ('pending','dispatched','applied','failed')),
  workflows text[] not null default '{}',
  revision text,
  error text,
  requested_by uuid,
  dispatched_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists phone_config_apply_jobs_system_created_idx
  on public.phone_config_apply_jobs (phone_system_id, created_at desc);
alter table public.phone_config_apply_jobs enable row level security;
revoke all on public.phone_config_apply_jobs from anon, authenticated;
grant select, insert, update on public.phone_config_apply_jobs to service_role;

-- S3: Dev Studio deployment lifecycle completion. A build row now records
-- the workflow run it dispatched, the SHA it targeted, and the live
-- /api/version verification that marks it complete.
alter table public.ai_deployments
  add column if not exists workflow_run_id bigint,
  add column if not exists target_sha text,
  add column if not exists verified_at timestamptz,
  add column if not exists verification jsonb;
create index if not exists ai_deployments_service_created_idx
  on public.ai_deployments (service, started_at desc);

-- Alert destination from the owner's setting (never a code hardcode):
-- Elizabeth directed voicemail + interoffice email alerts to 317-314-3757.
-- Stamp that number into the admin/super_admin notification preference the
-- alert functions already read (notification_preferences.sms_phone).
insert into public.notification_preferences (user_id, sms_phone)
select p.id, '+13173143757'
from public.profiles p
where p.role in ('admin', 'super_admin')
on conflict (user_id) do update
  set sms_phone = excluded.sms_phone
  where public.notification_preferences.sms_phone is distinct from excluded.sms_phone;
