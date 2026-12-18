-- Reconcile write-payload column drift flagged by CI Preflight step 74
-- ("Supabase write payloads — live production contract").
--
-- Root cause: 20261216010000_marketing_shell_intake_and_content.sql declared
-- advising_requests / event_registrations with CREATE TABLE IF NOT EXISTS,
-- but both tables already existed from 20260601000005_baseline_untracked_tables.sql
-- (a thinner shape) so the new columns were never created. certiport_exam_requests
-- was first created by 20260707000003_create_missing_tables.sql with a different
-- shape, so the 20260327000004_certificate_tables.sql columns never landed either.
--
-- Additive and idempotent. Safe on the live database and on a rebuild from scratch.
-- No data changes.

-- advising_requests (marketing advising form)
alter table public.advising_requests add column if not exists name text;
alter table public.advising_requests add column if not exists email text;
alter table public.advising_requests add column if not exists phone text;
alter table public.advising_requests add column if not exists program_interest text;
alter table public.advising_requests add column if not exists contact_methods text[] not null default '{}'::text[];
alter table public.advising_requests add column if not exists questions text;
alter table public.advising_requests add column if not exists source text;
alter table public.advising_requests add column if not exists notification_status text;

-- event_registrations (marketing events upsert + LMS event page, two shapes)
alter table public.event_registrations add column if not exists name text;
alter table public.event_registrations add column if not exists email text;
alter table public.event_registrations add column if not exists phone text;
alter table public.event_registrations add column if not exists source text;
alter table public.event_registrations add column if not exists created_at timestamptz not null default now();
alter table public.event_registrations add column if not exists updated_at timestamptz not null default now();

-- the marketing upsert writes (event_id, name, email, phone, status, source) and
-- never supplies user_id; the LMS page writes user_id. Both lanes must insert.
alter table public.event_registrations alter column user_id drop not null;

-- the marketing upsert uses onConflict 'event_id,email'
create unique index if not exists event_registrations_event_email_unique
  on public.event_registrations (event_id, email);

-- certiport_exam_requests (certiport exam request form)
alter table public.certiport_exam_requests add column if not exists user_id uuid;
alter table public.certiport_exam_requests add column if not exists exam_name text;
alter table public.certiport_exam_requests add column if not exists exam_category text;
alter table public.certiport_exam_requests add column if not exists course_id uuid;
alter table public.certiport_exam_requests add column if not exists program_slug text;
alter table public.certiport_exam_requests add column if not exists student_name text;
alter table public.certiport_exam_requests add column if not exists student_email text;
alter table public.certiport_exam_requests add column if not exists exam_title text;

create index if not exists idx_certiport_requests_user
  on public.certiport_exam_requests (user_id);
create index if not exists idx_certiport_requests_status
  on public.certiport_exam_requests (status);

-- partners (partner application approval)
alter table public.partners add column if not exists email text;

-- the approve route inserts (email, name, contact_name, status,
-- partner_application_id) and never supplies owner_name / contact_email.
alter table public.partners alter column owner_name drop not null;
alter table public.partners alter column contact_email drop not null;

-- Reload the PostgREST schema cache so the CI write-payload audit
-- (which reads the live OpenAPI schema) sees the columns above.
notify pgrst, 'reload schema';
