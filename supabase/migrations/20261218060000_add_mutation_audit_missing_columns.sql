-- CI Preflight repair (main run 50212310536, step "Supabase write payloads —
-- live production contract"): add the columns the runtime code writes that
-- production is genuinely missing.
--
-- Why these tables are short: migration 20261216010000 created
-- advising_requests / event_registrations with `create table if not exists`,
-- but both tables already existed in the older baseline shape
-- (20260601000005), so the newer column sets never landed. The certiport
-- table in production matches neither repo definition (20260327000004 /
-- 20260707000003), and partners never gained the `email` column the
-- partner-application approval route writes.
--
-- Part A — the 12 columns the mutation audit (scripts/audit-supabase-
-- mutations.ts) flags against production information_schema:
--   advising_requests (7), certiport_exam_requests (2),
--   event_registrations (2), partners (1).
--
-- Part B — columns the same code writes that production also lacks but the
-- audit structurally cannot flag: its payload parser
-- (scripts/lib/supabase-mutation-payload.ts topLevelObjectKeys) drops
-- shorthand properties, and it skips dynamic payload objects by design.
--   advising_requests.name            (insert shorthand, advising-request route)
--   event_registrations.email, .name  (upsert shorthand, events/register route)
--   certiport_exam_requests.exam_name, exam_category, program_slug,
--     student_name, student_email     (the route's primary insert row object;
--                                      only its literal fallback insert is
--                                      audit-visible)
--
-- Additive and idempotent only: no drops, no renames, no constraint or
-- data changes. Every column is nullable (except contact_methods, whose
-- intended definition carries a constant default) so each statement also
-- succeeds on a populated pre-existing table. partners holds live rows;
-- the other three tables are empty in production.
--
-- Part C — write-path traps folded in from PR #3384's
-- 20261218130000_reconcile_write_payload_columns.sql when the duplicate
-- CI-fix PRs were reconciled (Dec 18, 2026; #3384 closed as superseded,
-- its unique content preserved here): the event_registrations user_id
-- NOT NULL trap, the missing UNIQUE(event_id, email) arbiter for the
-- marketing upsert, the partners NOT NULL traps, and the PostgREST
-- schema-cache reload — the remainder of the audit's failures are a stale
-- cache hiding columns that already exist in information_schema, so the
-- reload runs at the end of this migration instead of as a separate
-- ops step.

-- ── Part A: audit-flagged columns ────────────────────────────────────────

alter table public.advising_requests
  add column if not exists email text;
alter table public.advising_requests
  add column if not exists phone text;
alter table public.advising_requests
  add column if not exists program_interest text;
alter table public.advising_requests
  add column if not exists contact_methods text[] not null default '{}';
alter table public.advising_requests
  add column if not exists questions text;
alter table public.advising_requests
  add column if not exists source text;
alter table public.advising_requests
  add column if not exists notification_status text;

alter table public.certiport_exam_requests
  add column if not exists user_id uuid references auth.users(id) on delete cascade;
alter table public.certiport_exam_requests
  add column if not exists exam_title text;

alter table public.event_registrations
  add column if not exists phone text;
alter table public.event_registrations
  add column if not exists source text;

alter table public.partners
  add column if not exists email text;

-- ── Part B: code-written columns the audit parser cannot see ─────────────

alter table public.advising_requests
  add column if not exists name text;

alter table public.event_registrations
  add column if not exists email text;
alter table public.event_registrations
  add column if not exists name text;

alter table public.certiport_exam_requests
  add column if not exists exam_name text;
alter table public.certiport_exam_requests
  add column if not exists exam_category text;
alter table public.certiport_exam_requests
  add column if not exists program_slug text;
alter table public.certiport_exam_requests
  add column if not exists student_name text;
alter table public.certiport_exam_requests
  add column if not exists student_email text;

-- ── Part C: write-path traps folded in from PR #3384's 20261218130000 ───
-- The marketing events upsert writes (event_id, name, email, phone,
-- status, source) and never supplies user_id; the LMS event page writes
-- user_id. Both lanes must be able to insert, so the baseline table's
-- user_id must not be mandatory.
alter table public.event_registrations alter column user_id drop not null;

-- The same upsert uses onConflict 'event_id,email'; without a unique
-- arbiter on those columns the upsert errors at runtime. (20261216010000
-- declares this constraint, but its CREATE TABLE IF NOT EXISTS never
-- took effect — see header.)
create unique index if not exists event_registrations_event_email_unique
  on public.event_registrations (event_id, email);

alter table public.event_registrations
  add column if not exists created_at timestamptz not null default now();
alter table public.event_registrations
  add column if not exists updated_at timestamptz not null default now();

alter table public.certiport_exam_requests
  add column if not exists course_id uuid;

create index if not exists idx_certiport_requests_user
  on public.certiport_exam_requests (user_id);
create index if not exists idx_certiport_requests_status
  on public.certiport_exam_requests (status);

-- The partner-application approve route inserts (email, name,
-- contact_name, status, partner_application_id) and never supplies
-- owner_name / contact_email; both must be nullable for that insert.
alter table public.partners alter column owner_name drop not null;
alter table public.partners alter column contact_email drop not null;

-- Reload the PostgREST schema cache so the CI write-payload audit (which
-- reads the live OpenAPI schema) sees every column above, including the
-- pre-existing columns the stale cache was hiding.
notify pgrst, 'reload schema';
