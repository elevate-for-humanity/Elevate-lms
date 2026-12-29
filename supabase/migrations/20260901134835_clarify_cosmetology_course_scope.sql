-- 20260901134835_clarify_cosmetology_course_scope: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

-- Keep the public course claim distinct from the registered apprenticeship's
-- separately governed workplace and regulatory hour requirements.

update public.courses
set short_description =
      'Self-paced cosmetology theory course supporting Indiana apprenticeship and licensure preparation',
    description =
      'Cosmetology theory and applied preparation covering hair, skin, nails, makeup, safety, and client service. Course duration reflects the authored lesson seat time; supervised workplace and regulatory training requirements are tracked separately in the apprenticeship system.',
    updated_at = now()
where slug = 'cosmetology-apprenticeship';
