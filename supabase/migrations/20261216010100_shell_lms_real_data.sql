-- Shell audit 2026-12-12 (LMS/dashboards): real-data backing for learner
-- surfaces that previously rendered invented rows or dead actions.
-- Additive only: RLS + own-row policies on existing tables, plus new
-- own-row tables for portfolio projects/shares, support replies, practice
-- missed-question review, and learner preferences.

-- ── Existing tables: enable RLS and scope to the signed-in learner ────────
alter table public.student_competency_progress enable row level security;
drop policy if exists shell_competency_progress_select_own on public.student_competency_progress;
create policy shell_competency_progress_select_own on public.student_competency_progress
  for select to authenticated using ((select auth.uid()) = user_id);

alter table public.competencies enable row level security;
drop policy if exists shell_competencies_select_authenticated on public.competencies;
create policy shell_competencies_select_authenticated on public.competencies
  for select to authenticated using (true);

alter table public.peer_review_assignments enable row level security;
drop policy if exists shell_peer_assignments_select_own on public.peer_review_assignments;
create policy shell_peer_assignments_select_own on public.peer_review_assignments
  for select to authenticated using ((select auth.uid()) = user_id);

alter table public.peer_reviews enable row level security;
drop policy if exists shell_peer_reviews_select_party on public.peer_reviews;
create policy shell_peer_reviews_select_party on public.peer_reviews
  for select to authenticated
  using ((select auth.uid()) in (reviewer_id, reviewee_id));
drop policy if exists shell_peer_reviews_insert_reviewer on public.peer_reviews;
create policy shell_peer_reviews_insert_reviewer on public.peer_reviews
  for insert to authenticated with check ((select auth.uid()) = reviewer_id);
drop policy if exists shell_peer_reviews_update_reviewer on public.peer_reviews;
create policy shell_peer_reviews_update_reviewer on public.peer_reviews
  for update to authenticated
  using ((select auth.uid()) = reviewer_id)
  with check ((select auth.uid()) = reviewer_id);

alter table public.study_sessions enable row level security;
drop policy if exists shell_study_sessions_select_host on public.study_sessions;
create policy shell_study_sessions_select_host on public.study_sessions
  for select to authenticated using ((select auth.uid()) = host_id);
drop policy if exists shell_study_sessions_insert_host on public.study_sessions;
create policy shell_study_sessions_insert_host on public.study_sessions
  for insert to authenticated with check ((select auth.uid()) = host_id);
drop policy if exists shell_study_sessions_update_host on public.study_sessions;
create policy shell_study_sessions_update_host on public.study_sessions
  for update to authenticated
  using ((select auth.uid()) = host_id)
  with check ((select auth.uid()) = host_id);
drop policy if exists shell_study_sessions_delete_host on public.study_sessions;
create policy shell_study_sessions_delete_host on public.study_sessions
  for delete to authenticated using ((select auth.uid()) = host_id);

alter table public.resource_bookmarks enable row level security;
drop policy if exists shell_resource_bookmarks_own on public.resource_bookmarks;
create policy shell_resource_bookmarks_own on public.resource_bookmarks
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create unique index if not exists resource_bookmarks_user_resource_uidx
  on public.resource_bookmarks(user_id, resource_id);

alter table public.support_tickets enable row level security;
drop policy if exists shell_support_tickets_select_own on public.support_tickets;
create policy shell_support_tickets_select_own on public.support_tickets
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists shell_support_tickets_insert_own on public.support_tickets;
create policy shell_support_tickets_insert_own on public.support_tickets
  for insert to authenticated with check ((select auth.uid()) = user_id);

alter table public.content_library enable row level security;
drop policy if exists shell_content_library_select_public on public.content_library;
create policy shell_content_library_select_public on public.content_library
  for select to authenticated using (coalesce(is_public, false));

-- Learners may replace an unapproved external-course certificate upload.
drop policy if exists shell_external_completion_update_own on public.external_course_completions;
create policy shell_external_completion_update_own on public.external_course_completions
  for update to authenticated
  using ((select auth.uid()) = user_id and approved_at is null)
  with check ((select auth.uid()) = user_id and approved_at is null);

-- ── New own-row tables ────────────────────────────────────────────────────
create table if not exists public.portfolio_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  description text check (description is null or char_length(description) <= 4000),
  project_url text check (project_url is null or char_length(project_url) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- portfolio_projects can already exist without the columns the policy
-- below references (in production it predates this migration with a
-- name/status column set and no user_id / title / project_url).
-- CREATE TABLE IF NOT EXISTS above is then a no-op and CREATE POLICY
-- fails on the missing user_id column, so add the columns first. No
-- NOT NULL: the adds must also succeed on a populated table; on a
-- fresh rebuild the CREATE TABLE above already defined them and
-- these are no-ops.
alter table public.portfolio_projects
  add column if not exists user_id uuid references auth.users(id) on delete cascade,
  add column if not exists title text,
  add column if not exists project_url text;
alter table public.portfolio_projects enable row level security;
drop policy if exists shell_portfolio_projects_own on public.portfolio_projects;
create policy shell_portfolio_projects_own on public.portfolio_projects
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.portfolio_shares (
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz
);
alter table public.portfolio_shares enable row level security;
drop policy if exists shell_portfolio_shares_own on public.portfolio_shares;
create policy shell_portfolio_shares_own on public.portfolio_shares
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.support_ticket_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 8000),
  created_at timestamptz not null default now()
);
alter table public.support_ticket_replies enable row level security;
drop policy if exists shell_support_replies_select_ticket_owner on public.support_ticket_replies;
create policy shell_support_replies_select_ticket_owner on public.support_ticket_replies
  for select to authenticated using (
    exists (
      select 1 from public.support_tickets t
      where t.id = ticket_id and t.user_id = (select auth.uid())
    )
  );
drop policy if exists shell_support_replies_insert_ticket_owner on public.support_ticket_replies;
create policy shell_support_replies_insert_ticket_owner on public.support_ticket_replies
  for insert to authenticated with check (
    author_id = (select auth.uid())
    and exists (
      select 1 from public.support_tickets t
      where t.id = ticket_id and t.user_id = (select auth.uid())
    )
  );

create table if not exists public.practice_missed_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  question_hash text not null,
  question text not null,
  options jsonb not null default '[]'::jsonb,
  answer integer not null,
  explanation text,
  source text,
  missed_at timestamptz not null default now(),
  review_after timestamptz not null default (now() + interval '24 hours'),
  correct_streak integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, question_hash)
);
alter table public.practice_missed_questions enable row level security;
drop policy if exists shell_practice_missed_own on public.practice_missed_questions;
create policy shell_practice_missed_own on public.practice_missed_questions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  language text not null default 'en' check (char_length(language) between 2 and 12),
  timezone text not null default 'America/Indiana/Indianapolis'
    check (char_length(timezone) between 1 and 80),
  appearance text not null default 'light' check (appearance in ('light', 'dark', 'system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_preferences enable row level security;
drop policy if exists shell_user_preferences_own on public.user_preferences;
create policy shell_user_preferences_own on public.user_preferences
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select on public.student_competency_progress, public.competencies,
  public.peer_review_assignments, public.content_library to authenticated;
grant select, insert, update on public.peer_reviews to authenticated;
grant select, insert, update, delete on public.study_sessions,
  public.resource_bookmarks, public.portfolio_projects, public.portfolio_shares,
  public.practice_missed_questions, public.user_preferences to authenticated;
grant select, insert on public.support_tickets, public.support_ticket_replies to authenticated;
