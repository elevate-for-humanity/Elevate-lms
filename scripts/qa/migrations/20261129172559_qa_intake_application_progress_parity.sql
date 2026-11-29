-- QA ONLY: restore columns required by the canonical application intake and
-- lesson-completion writers. Production was inspected read-only for exact types.
-- Preserve existing applications/progress; no student or progress backfill.
BEGIN;
SET LOCAL lock_timeout = '10s';
DO $qa$
BEGIN
  IF to_regclass('private.qa_environment_identity') IS NULL OR
     (SELECT array_agg(project_ref ORDER BY project_ref) FROM private.qa_environment_identity)
       IS DISTINCT FROM ARRAY['isdgjcdabhxxozarmxta']::text[] THEN
    RAISE EXCEPTION 'Intake/progress parity requires the isolated QA identity';
  END IF;
  IF to_regclass('public.applications') IS NULL OR
     to_regclass('public.lesson_progress') IS NULL OR
     to_regclass('public.program_enrollments') IS NULL THEN
    RAISE EXCEPTION 'Intake/progress parity prerequisites missing';
  END IF;
END;
$qa$;
ALTER TABLE public.applications
  ADD COLUMN IF NOT EXISTS metadata jsonb,
  ADD COLUMN IF NOT EXISTS transfer_hours_claimed integer,
  ADD COLUMN IF NOT EXISTS intake_stage text DEFAULT 'submitted',
  ADD COLUMN IF NOT EXISTS county_of_residence text,
  ADD COLUMN IF NOT EXISTS household_income numeric,
  ADD COLUMN IF NOT EXISTS family_size smallint,
  ADD COLUMN IF NOT EXISTS modality_preference text;
DO $constraints$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.applications'::regclass AND conname='applications_transfer_hours_claimed_check') THEN
    ALTER TABLE public.applications ADD CONSTRAINT applications_transfer_hours_claimed_check CHECK(transfer_hours_claimed >= 0);
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.applications'::regclass AND conname='applications_modality_preference_check') THEN
    ALTER TABLE public.applications ADD CONSTRAINT applications_modality_preference_check CHECK(modality_preference IS NULL OR modality_preference IN ('in_person','virtual','hybrid'));
  END IF;
END;
$constraints$;
-- Legacy progress has no proven enrollment mapping. Leave it NULL instead of
-- inventing associations; new completion requests supply their verified ID.
ALTER TABLE public.lesson_progress
  ADD COLUMN IF NOT EXISTS enrollment_id uuid,
  ADD COLUMN IF NOT EXISTS time_spent_seconds integer DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
DO $fk$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.lesson_progress'::regclass AND conname='lesson_progress_enrollment_fk') THEN
    ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_enrollment_fk
      FOREIGN KEY(enrollment_id) REFERENCES public.program_enrollments(id) ON DELETE CASCADE;
  END IF;
END;
$fk$;
CREATE INDEX IF NOT EXISTS qa_lesson_progress_enrollment_id_idx ON public.lesson_progress(enrollment_id);
-- Existing RLS, table privileges, ownership and row policies remain unchanged.
NOTIFY pgrst, 'reload schema';
COMMIT;
