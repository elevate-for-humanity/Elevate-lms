-- 20260923230338_host_shop_training_activity_ledger: record of the migration applied to production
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

-- Add a repeatable, auditable Host Shop service/task ledger to the existing
-- competency_log table. Ledger entries remain evidence only: they do not
-- create hour_entries or complete the canonical Appendix A competency record.

ALTER TABLE public.competency_log
  ALTER COLUMN skill_id DROP NOT NULL,
  ALTER COLUMN hours_credited TYPE numeric(5,2) USING hours_credited::numeric,
  ADD COLUMN IF NOT EXISTS enrollment_id uuid REFERENCES public.program_enrollments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS placement_id uuid REFERENCES public.apprentice_placements(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS program_slug text,
  ADD COLUMN IF NOT EXISTS activity_key text,
  ADD COLUMN IF NOT EXISTS activity_category text,
  ADD COLUMN IF NOT EXISTS activity_label text,
  ADD COLUMN IF NOT EXISTS activity_source text,
  ADD COLUMN IF NOT EXISTS performance_subject text,
  ADD COLUMN IF NOT EXISTS evidence_url text,
  ADD COLUMN IF NOT EXISTS recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'competency_log_identity_check'
      AND conrelid = 'public.competency_log'::regclass
  ) THEN
    ALTER TABLE public.competency_log
      ADD CONSTRAINT competency_log_identity_check CHECK (
        skill_id IS NOT NULL OR
        (activity_key IS NOT NULL AND activity_category IS NOT NULL AND activity_label IS NOT NULL)
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'competency_log_activity_source_check'
      AND conrelid = 'public.competency_log'::regclass
  ) THEN
    ALTER TABLE public.competency_log
      ADD CONSTRAINT competency_log_activity_source_check CHECK (
        activity_source IS NULL OR activity_source IN ('appendix_a', 'program_curriculum', 'legacy_skill')
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'competency_log_performance_subject_check'
      AND conrelid = 'public.competency_log'::regclass
  ) THEN
    ALTER TABLE public.competency_log
      ADD CONSTRAINT competency_log_performance_subject_check CHECK (
        performance_subject IS NULL OR performance_subject IN ('client', 'model', 'mannequin', 'shop_task', 'other')
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'competency_log_service_count_check'
      AND conrelid = 'public.competency_log'::regclass
  ) THEN
    ALTER TABLE public.competency_log
      ADD CONSTRAINT competency_log_service_count_check CHECK (service_count > 0) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'competency_log_hours_credited_check'
      AND conrelid = 'public.competency_log'::regclass
  ) THEN
    ALTER TABLE public.competency_log
      ADD CONSTRAINT competency_log_hours_credited_check CHECK (
        hours_credited >= 0 AND hours_credited <= 24
      ) NOT VALID;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_competency_log_enrollment_date
  ON public.competency_log (enrollment_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_competency_log_placement_date
  ON public.competency_log (placement_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_competency_log_activity_key
  ON public.competency_log (activity_key);

DROP POLICY IF EXISTS "competency_log_apprentice_insert" ON public.competency_log;
CREATE POLICY "competency_log_apprentice_insert"
  ON public.competency_log
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = apprentice_id
    AND status = 'pending'
    AND supervisor_verified = false
    AND supervisor_verified_at IS NULL
    AND verifier_user_id IS NULL
    AND verifier_supervisor_id IS NULL
    AND verified_shop_id IS NULL
    AND verification_auth_path IS NULL
    AND (recorded_by IS NULL OR recorded_by = auth.uid())
  );

CREATE OR REPLACE FUNCTION public.enforce_competency_log_verifier_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  matched_placement public.apprentice_placements%ROWTYPE;
  verifier_is_authorized boolean := false;
BEGIN
  IF NEW.status = 'verified' OR NEW.supervisor_verified = true THEN
    IF NEW.status <> 'verified' OR NEW.supervisor_verified IS NOT TRUE THEN
      RAISE EXCEPTION 'Verified status and supervisor verification must be recorded together';
    END IF;

    IF TG_OP = 'UPDATE'
       AND OLD.status = 'verified'
       AND OLD.supervisor_verified = true
       AND OLD.apprentice_id IS NOT DISTINCT FROM NEW.apprentice_id
       AND OLD.program_slug IS NOT DISTINCT FROM NEW.program_slug
       AND OLD.placement_id IS NOT DISTINCT FROM NEW.placement_id
       AND OLD.verifier_user_id IS NOT DISTINCT FROM NEW.verifier_user_id
       AND OLD.verified_shop_id IS NOT DISTINCT FROM NEW.verified_shop_id THEN
      RETURN NEW;
    END IF;

    IF NEW.verifier_user_id IS NULL OR NEW.verified_shop_id IS NULL OR NEW.supervisor_verified_at IS NULL THEN
      RAISE EXCEPTION 'Verified training activity requires verifier, Host Shop, and verification time';
    END IF;

    SELECT placement.*
      INTO matched_placement
      FROM public.apprentice_placements AS placement
     WHERE placement.student_id = NEW.apprentice_id
       AND placement.shop_id = NEW.verified_shop_id
       AND placement.status = 'active'
       AND (NEW.placement_id IS NULL OR placement.id = NEW.placement_id)
       AND (NEW.program_slug IS NULL OR placement.program_slug = NEW.program_slug)
     ORDER BY placement.start_date DESC
     LIMIT 1;

    IF matched_placement.id IS NULL THEN
      RAISE EXCEPTION 'Verified training activity requires a matching active apprentice placement';
    END IF;
    NEW.placement_id := matched_placement.id;

    verifier_is_authorized := COALESCE(
      matched_placement.supervisor_user_id = NEW.verifier_user_id,
      false
    );

    IF verifier_is_authorized IS NOT TRUE THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.shop_staff AS staff
         WHERE staff.shop_id = NEW.verified_shop_id
           AND staff.user_id = NEW.verifier_user_id
           AND staff.active = true
           AND lower(COALESCE(staff.role, '')) IN ('owner', 'manager', 'supervisor', 'mentor', 'admin')
      ) INTO verifier_is_authorized;
    END IF;

    IF verifier_is_authorized IS NOT TRUE THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.shops AS shop
          JOIN public.partner_users AS partner_user ON partner_user.partner_id = shop.partner_id
         WHERE shop.id = NEW.verified_shop_id
           AND shop.active = true
           AND partner_user.user_id = NEW.verifier_user_id
           AND partner_user.status = 'active'
           AND lower(COALESCE(partner_user.role, '')) IN
             ('owner', 'partner_admin', 'admin', 'manager', 'supervisor', 'mentor')
      ) INTO verifier_is_authorized;
    END IF;

    IF verifier_is_authorized IS NOT TRUE THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.profiles AS profile
         WHERE profile.id = NEW.verifier_user_id
           AND lower(COALESCE(profile.role, '')) IN ('admin', 'super_admin', 'org_admin')
      ) INTO verifier_is_authorized;
    END IF;

    IF verifier_is_authorized IS NOT TRUE THEN
      RAISE EXCEPTION 'Verifier is not authorized for this Host Shop placement';
    END IF;

    IF auth.uid() IS NOT NULL AND auth.uid() <> NEW.verifier_user_id THEN
      RAISE EXCEPTION 'Authenticated verifier must match the recorded verifier';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_competency_log_verifier_integrity() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_competency_log_verifier_integrity() FROM anon;
REVOKE ALL ON FUNCTION public.enforce_competency_log_verifier_integrity() FROM authenticated;

DROP TRIGGER IF EXISTS competency_log_verifier_integrity ON public.competency_log;
CREATE TRIGGER competency_log_verifier_integrity
  BEFORE INSERT OR UPDATE ON public.competency_log
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_competency_log_verifier_integrity();

COMMENT ON COLUMN public.competency_log.activity_key IS
  'Stable repeatable service/task identifier. Counts are evidence and do not complete Appendix A.';
COMMENT ON COLUMN public.competency_log.hours_credited IS
  'Practice-duration evidence only; it does not create or approve an hour_entries record.';
COMMENT ON COLUMN public.competency_log.activity_source IS
  'appendix_a mirrors approved source text; program_curriculum is explicitly non-Appendix training activity.';
COMMENT ON TABLE public.competency_log IS
  'Auditable repeatable apprentice service/task ledger. Appendix C workflow concepts are used, but legacy numeric program facts are not copied.';
