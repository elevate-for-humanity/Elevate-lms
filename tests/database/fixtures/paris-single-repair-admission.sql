-- Synthetic dependencies for the PARIS admission RPCs. This fixture is used
-- only in the empty, loopback-only paris_admission_regression database.
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
do $$ begin create role service_role bypassrls; exception when duplicate_object then null; end $$;
-- Other tests in the disposable CI PostgreSQL service may have created this
-- role without Supabase's BYPASSRLS attribute. Model that attribute on a
-- dedicated test principal instead of altering a role shared by other tests.
create role paris_admission_regression_service nologin inherit bypassrls;
grant service_role to paris_admission_regression_service;
create schema auth;
create table auth.users (id uuid primary key);
create table public.profiles (id uuid primary key references auth.users(id), role text not null);
create table public.ultimate_course_builds (
  id uuid primary key, status text not null, profile jsonb not null default '{}'::jsonb
);
create table public.ultimate_build_jobs (
  id uuid primary key,
  build_id uuid not null references public.ultimate_course_builds(id),
  job_type text not null,
  status text not null,
  monitor jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default statement_timestamp()
);
grant usage on schema public,auth to anon,authenticated,service_role;
grant select on public.profiles to service_role;
grant select,update on public.ultimate_course_builds,public.ultimate_build_jobs to service_role;
