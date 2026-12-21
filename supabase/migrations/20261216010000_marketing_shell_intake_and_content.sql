-- Marketing shell build (shell audit M1/M2/M3, 2026-12-12).
-- Additive only. New intake tables behind the marketing endpoints that
-- previously 404'd (compliance report showed fake success), discussion
-- likes, event registrations, and review columns for apprentice hours.
-- Existing content tables (partners, testimonials, events, webinars,
-- videos) are reused by the rebuilt pages; this migration only ensures
-- their public-read policies exist where the tables exist.
--
-- Intake/registration tables are service-role only: RLS enabled, no
-- anon/authenticated policies, grants revoked. The API routes write with
-- the service role after validation/rate limiting.

create table if not exists public.compliance_reports (
  id uuid primary key default gen_random_uuid(),
  report_type text not null,
  description text not null,
  anonymous boolean not null default false,
  reporter_name text,
  reporter_email text,
  reporter_user_id uuid references auth.users(id) on delete set null,
  status text not null default 'new' check (status in ('new','reviewing','resolved','closed')),
  source text,
  notification_status text,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.advising_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text, -- optional on the advising form (phone-only requests allowed)
  phone text,
  program_interest text,
  contact_methods text[] not null default '{}',
  questions text,
  status text not null default 'new' check (status in ('new','contacted','scheduled','closed')),
  source text,
  notification_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.licensing_requests (
  id uuid primary key default gen_random_uuid(),
  organization text not null,
  contact_name text not null,
  email text not null,
  phone text,
  request_type text,
  student_volume text,
  timeline text,
  details text,
  status text not null default 'new' check (status in ('new','reviewing','responded','closed')),
  source text,
  notification_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  email text not null,
  phone text,
  status text not null default 'registered' check (status in ('registered','waitlisted','cancelled','attended')),
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_registrations_event_email_unique unique (event_id, email)
);

create table if not exists public.discussion_likes (
  id uuid primary key default gen_random_uuid(),
  -- No FK: program_discussions has no proven PK/unique on id in the
  -- baseline shape; the RPC validates the thread exists.
  thread_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint discussion_likes_thread_user_unique unique (thread_id, user_id)
);

-- Discussion replies: the thread page reads thread_id/author_id; ensure
-- the columns exist on the baseline-shaped table.
alter table public.program_discussion_replies
  add column if not exists thread_id uuid;
alter table public.program_discussion_replies
  add column if not exists author_id uuid references auth.users(id) on delete set null;
create index if not exists idx_program_discussion_replies_thread
  on public.program_discussion_replies(thread_id, created_at);

-- Apprentice hours review decision (case-manager approve/reject).
alter table public.ojt_hours_log
  add column if not exists review_status text check (review_status in ('pending','approved','rejected'));
alter table public.ojt_hours_log
  add column if not exists reviewed_by uuid references auth.users(id) on delete set null;
alter table public.ojt_hours_log
  add column if not exists reviewed_at timestamptz;
alter table public.ojt_hours_log
  add column if not exists review_notes text;

create index if not exists idx_compliance_reports_status_created
  on public.compliance_reports(status, created_at desc);
create index if not exists idx_advising_requests_status_created
  on public.advising_requests(status, created_at desc);
create index if not exists idx_licensing_requests_status_created
  on public.licensing_requests(status, created_at desc);
create index if not exists idx_event_registrations_event
  on public.event_registrations(event_id, status);

-- Idempotent discussion like: one like per user per thread, counter only
-- moves when a new like row lands. program_discussions.likes is text in
-- the baseline shape and numeric in newer shapes; the cast through text
-- works for both.
create or replace function public.increment_discussion_like(p_thread_id uuid, p_user_id uuid)
returns table (likes bigint, already_liked boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  inserted_count integer;
  current_likes bigint;
begin
  if not exists (select 1 from public.program_discussions where id = p_thread_id) then
    raise exception 'DISCUSSION_NOT_FOUND';
  end if;

  insert into public.discussion_likes (thread_id, user_id)
  values (p_thread_id, p_user_id)
  on conflict (thread_id, user_id) do nothing;
  get diagnostics inserted_count = row_count;

  if inserted_count > 0 then
    update public.program_discussions
    set likes = (coalesce(nullif(likes::text, '')::bigint, 0) + 1)::text,
        updated_at = now()
    where id = p_thread_id;
  end if;

  select coalesce(nullif(likes::text, '')::bigint, 0)
    into current_likes
  from public.program_discussions
  where id = p_thread_id;

  return query select current_likes, inserted_count = 0;
end;
$$;

revoke all on function public.increment_discussion_like(uuid, uuid) from public, anon, authenticated;
grant execute on function public.increment_discussion_like(uuid, uuid) to service_role;

-- RLS: intake/registration/like tables are service-role only.
do $$
declare
  t text;
begin
  foreach t in array array[
    'compliance_reports', 'advising_requests', 'licensing_requests',
    'event_registrations', 'discussion_likes'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;

-- Public-read policies for the content tables the rebuilt marketing pages
-- read with the anon key. Created only when the table exists and the
-- policy is absent; existing policies are never altered.
do $$
begin
  if to_regclass('public.partners') is not null
     and not exists (select 1 from pg_policy where polrelid = 'public.partners'::regclass and polname = 'partners_public_read_active') then
    alter table public.partners enable row level security;
    create policy partners_public_read_active on public.partners
      for select to anon, authenticated using (is_active = true);
    grant select on public.partners to anon, authenticated;
  end if;

  if to_regclass('public.testimonials') is not null
     and not exists (select 1 from pg_policy where polrelid = 'public.testimonials'::regclass and polname = 'testimonials_public_read_published') then
    alter table public.testimonials enable row level security;
    create policy testimonials_public_read_published on public.testimonials
      for select to anon, authenticated using (published = true);
    grant select on public.testimonials to anon, authenticated;
  end if;

  if to_regclass('public.events') is not null
     and not exists (select 1 from pg_policy where polrelid = 'public.events'::regclass and polname = 'events_public_read_active') then
    alter table public.events enable row level security;
    create policy events_public_read_active on public.events
      for select to anon, authenticated using (is_active = true);
    grant select on public.events to anon, authenticated;
  end if;

  if to_regclass('public.webinars') is not null
     and not exists (select 1 from pg_policy where polrelid = 'public.webinars'::regclass and polname = 'webinars_public_read') then
    alter table public.webinars enable row level security;
    create policy webinars_public_read on public.webinars
      for select to anon, authenticated using (is_public = true);
    grant select on public.webinars to anon, authenticated;
  end if;

  if to_regclass('public.videos') is not null
     and not exists (select 1 from pg_policy where polrelid = 'public.videos'::regclass and polname = 'videos_public_read_published') then
    alter table public.videos enable row level security;
    create policy videos_public_read_published on public.videos
      for select to anon, authenticated using (published = true);
    grant select on public.videos to anon, authenticated;
  end if;
end $$;
