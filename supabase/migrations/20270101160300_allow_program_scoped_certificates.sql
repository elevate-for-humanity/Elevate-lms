-- Renumbered 2027-01-01 (duplicate-version hygiene, corrective audit):
-- originally 20260822140500_allow_program_scoped_certificates.sql; its version was shared with another migration
-- file, which broke Supabase Preview replay on the schema_migrations
-- primary key. Content unchanged apart from this note; every statement
-- is idempotent and position-independent (proof in
-- gate-train/unified-team-corrective-audit-20270101.md).
-- Program completion certificates are distinct from course completion certificates.
-- A program certificate may cover multiple required courses, so course_id must
-- not be mandatory on the canonical certificates table.

alter table public.certificates
  alter column course_id drop not null;

comment on column public.certificates.course_id is
  'Course scope for COURSE_COMPLETION certificates; NULL for PROGRAM_COMPLETION certificates.';
