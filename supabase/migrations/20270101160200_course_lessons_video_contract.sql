-- Renumbered 2027-01-01 (duplicate-version hygiene, corrective audit):
-- originally 20260825130000_course_lessons_video_contract.sql; its version was shared with another migration
-- file, which broke Supabase Preview replay on the schema_migrations
-- primary key. Content unchanged apart from this note; every statement
-- is idempotent and position-independent (proof in
-- gate-train/unified-team-corrective-audit-20270101.md).
-- Keep repository schema authority aligned with the live canonical course_lessons video contract.
-- These columns already exist in production; IF NOT EXISTS makes this migration idempotent.
alter table public.course_lessons
  add column if not exists video_url text,
  add column if not exists video_status text,
  add column if not exists video_error text;
