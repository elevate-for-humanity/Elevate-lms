-- 20260910080456_align_apprenticeship_children_to_program_enrollments: record of the migration applied to production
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

-- Canonical enrollment architecture:
--   program_enrollments owns enrollment state;
--   apprentice_notifications and ojt_hours_log are apprenticeship children.
-- Existing production rows were checked before this migration: no orphaned
-- apprenticeship_id or employer_id values were present.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'program_enrollments_employer_id_fkey'
      AND conrelid = 'public.program_enrollments'::regclass
  ) THEN
    ALTER TABLE public.program_enrollments
      ADD CONSTRAINT program_enrollments_employer_id_fkey
      FOREIGN KEY (employer_id) REFERENCES public.employers(id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'apprentice_notifications_apprenticeship_id_fkey'
      AND conrelid = 'public.apprentice_notifications'::regclass
  ) THEN
    ALTER TABLE public.apprentice_notifications
      ADD CONSTRAINT apprentice_notifications_apprenticeship_id_fkey
      FOREIGN KEY (apprenticeship_id) REFERENCES public.program_enrollments(id)
      ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ojt_hours_log_apprenticeship_id_fkey'
      AND conrelid = 'public.ojt_hours_log'::regclass
  ) THEN
    ALTER TABLE public.ojt_hours_log
      ADD CONSTRAINT ojt_hours_log_apprenticeship_id_fkey
      FOREIGN KEY (apprenticeship_id) REFERENCES public.program_enrollments(id)
      ON DELETE CASCADE;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_program_enrollments_apprentice_status
  ON public.program_enrollments (status, enrollment_type)
  WHERE enrollment_type = 'apprentice';

CREATE INDEX IF NOT EXISTS idx_apprentice_notifications_enrollment
  ON public.apprentice_notifications (apprenticeship_id);

CREATE INDEX IF NOT EXISTS idx_ojt_hours_log_enrollment_work_date
  ON public.ojt_hours_log (apprenticeship_id, work_date);

COMMENT ON COLUMN public.apprentice_notifications.apprenticeship_id IS
  'Canonical program_enrollments.id for an apprenticeship enrollment.';

COMMENT ON COLUMN public.ojt_hours_log.apprenticeship_id IS
  'Canonical program_enrollments.id for an apprenticeship enrollment.';
