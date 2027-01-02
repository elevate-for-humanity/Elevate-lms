-- Renumbered 2027-01-01 (duplicate-version hygiene, corrective audit):
-- originally 20260526000001_intake_document_urls.sql; its version was shared with another migration
-- file, which broke Supabase Preview replay on the schema_migrations
-- primary key. Content unchanged apart from this note; every statement
-- is idempotent and position-independent (proof in
-- gate-train/unified-team-corrective-audit-20270101.md).
-- Add document_urls column to apprenticeship_intake.
-- Stores storage paths of files uploaded via /api/intake/upload before submission.
-- Paths are relative to the 'documents' bucket (e.g. intake-documents/ts-rand/type-name.pdf).

ALTER TABLE public.apprenticeship_intake
  ADD COLUMN IF NOT EXISTS document_urls TEXT[] DEFAULT '{}';
