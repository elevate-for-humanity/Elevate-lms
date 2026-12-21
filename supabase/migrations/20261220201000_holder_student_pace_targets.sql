-- holder_student_pace_targets (Dec 20, 2026 — holder build Phase 3)
--
-- Per-enrollment weekly pace targets set by a program holder: how many
-- lessons the student should complete each week. One row per
-- (program_holder_id, enrollment_id); when no row exists the portal
-- computes the system default (published lessons / 8 weeks) in
-- lib/program-holder/pace.ts — the default is never stored.
--
-- Defensive/idempotent, following the house pattern for holder tables
-- (see 20260420000003_program_holder_reports.sql): CREATE TABLE IF NOT
-- EXISTS, the unique constraint re-asserted in a DO block in case the
-- table was created by an earlier partial run, indexes IF NOT EXISTS,
-- policies dropped and recreated.

CREATE TABLE IF NOT EXISTS public.holder_student_pace_targets (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  program_holder_id uuid        NOT NULL REFERENCES public.program_holders(id) ON DELETE CASCADE,
  enrollment_id     uuid        NOT NULL REFERENCES public.program_enrollments(id) ON DELETE CASCADE,
  lessons_per_week  integer     NOT NULL CHECK (lessons_per_week > 0 AND lessons_per_week <= 500),
  set_by            uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.holder_student_pace_targets'::regclass
      AND conname = 'holder_student_pace_targets_holder_enrollment_key'
  ) THEN
    ALTER TABLE public.holder_student_pace_targets
      ADD CONSTRAINT holder_student_pace_targets_holder_enrollment_key
      UNIQUE (program_holder_id, enrollment_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_holder_pace_targets_holder_id
  ON public.holder_student_pace_targets(program_holder_id);
CREATE INDEX IF NOT EXISTS idx_holder_pace_targets_enrollment_id
  ON public.holder_student_pace_targets(enrollment_id);

-- updated_at trigger
CREATE OR REPLACE FUNCTION public.set_holder_pace_targets_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$;

DROP TRIGGER IF EXISTS trg_holder_pace_targets_updated_at ON public.holder_student_pace_targets;
CREATE TRIGGER trg_holder_pace_targets_updated_at
  BEFORE UPDATE ON public.holder_student_pace_targets
  FOR EACH ROW EXECUTE FUNCTION public.set_holder_pace_targets_updated_at();

-- RLS: admins read/write all; a program holder reads/writes only the
-- targets attached to her own holder record. (The LMS API additionally
-- verifies the enrollment belongs to the holder before writing.)
ALTER TABLE public.holder_student_pace_targets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_all_holder_pace_targets"    ON public.holder_student_pace_targets;
DROP POLICY IF EXISTS "ph_own_pace_targets_select"        ON public.holder_student_pace_targets;
DROP POLICY IF EXISTS "ph_own_pace_targets_insert"        ON public.holder_student_pace_targets;
DROP POLICY IF EXISTS "ph_own_pace_targets_update"        ON public.holder_student_pace_targets;
DROP POLICY IF EXISTS "ph_own_pace_targets_delete"        ON public.holder_student_pace_targets;

CREATE POLICY "admin_all_holder_pace_targets" ON public.holder_student_pace_targets
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid()
        AND role IN ('admin','super_admin','staff')
    )
  );

CREATE POLICY "ph_own_pace_targets_select" ON public.holder_student_pace_targets
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.program_holders ph
      WHERE ph.id = program_holder_id
        AND ph.user_id = auth.uid()
    )
  );

CREATE POLICY "ph_own_pace_targets_insert" ON public.holder_student_pace_targets
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.program_holders ph
      WHERE ph.id = program_holder_id
        AND ph.user_id = auth.uid()
    )
  );

CREATE POLICY "ph_own_pace_targets_update" ON public.holder_student_pace_targets
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.program_holders ph
      WHERE ph.id = program_holder_id
        AND ph.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.program_holders ph
      WHERE ph.id = program_holder_id
        AND ph.user_id = auth.uid()
    )
  );

CREATE POLICY "ph_own_pace_targets_delete" ON public.holder_student_pace_targets
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.program_holders ph
      WHERE ph.id = program_holder_id
        AND ph.user_id = auth.uid()
    )
  );
