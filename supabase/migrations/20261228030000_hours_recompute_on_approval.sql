-- Hours recompute on approval, Dec 27, 2026: approving an hour entry did
-- not recompute the downstream totals. Rebecca Sebree's Dec 24 batch
-- approval (10 entries, 59.90 hours, approved by her host shop) left her
-- apprentices row at NULL and her enrollment at 0 until both were
-- hand-corrected, because the only propagation lived in one application
-- path that a batch approval can bypass.
--
-- The totals invariant, derived from live production data (every
-- consistent apprentice record, e.g. Jordan White 1,549.03, Danielle
-- Kulcsar 258.86, Michael Lamping 335.29, Reese Ewing 286.10, Logan Hood
-- 409.87): for each student,
--   apprentices.hours_completed = apprentices.ojl_hours
--   = program_enrollments.practical_hours_completed
--   = SUM over approved hour_entries of the recorded value,
-- where the recorded value is the codebase's own recordedHours contract
-- (lib/apprenticeship/recorded-hours.ts): accepted_hours when present
-- (an approver may adjust, and an explicit accepted zero counts as zero),
-- else hours_claimed, else the legacy hours column, clamped at zero.
-- program_enrollments.total_hours_completed = theory_hours_completed
-- (maintained from LMS lesson progress, untouched here) + practical.
-- No source_type or category exclusions: live totals include manual,
-- ojl, timeclock, host_shop and transfer-credited entries alike (Davon
-- Swanson's 663.48 in_state_barber_school transfer entry sits in his
-- practical total; Jordan White's total includes his 350.00 transfer
-- entry). "Approved" uses the status set of the platform's canonical
-- approved-hours reader (lib/hours/get-approved-hours.ts).
--
-- The pre-existing sync_apprentice_ojl_from_hour_entries() is NOT wired
-- up by this migration and is dropped below: it has no trigger and no
-- callers, it never updates program_enrollments at all (half the
-- defect), and its sum reads accepted_hours only, dropping any approved
-- row whose accepted_hours is NULL instead of falling back to
-- hours_claimed as the recordedHours contract requires.
--
-- This migration installs the recompute at the one layer no approval
-- path can bypass: an AFTER trigger on hour_entries. Every approval --
-- single, batch, shop-side, admin RPC, or direct ledger write -- now
-- flows into both totals in the same transaction.

CREATE OR REPLACE FUNCTION public.recompute_apprentice_hours_totals(
  p_user_id uuid,
  p_application_id uuid DEFAULT NULL,
  p_program_slug text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total numeric;
BEGIN
  IF p_user_id IS NULL AND p_application_id IS NULL THEN
    RETURN;
  END IF;

  SELECT coalesce(sum(greatest(coalesce(he.accepted_hours, he.hours_claimed, he.hours::numeric, 0), 0)), 0)
    INTO v_total
    FROM public.hour_entries he
   WHERE he.status IN ('approved', 'verified', 'accepted', 'complete', 'completed', 'locked')
     AND ( (p_user_id IS NOT NULL AND he.user_id = p_user_id)
        OR (p_application_id IS NOT NULL AND he.apprentice_application_id = p_application_id) )
     AND (p_program_slug IS NULL OR he.program_slug = p_program_slug);

  UPDATE public.apprentices a
     SET hours_completed = v_total,
         ojl_hours = v_total,
         updated_at = now()
   WHERE (p_user_id IS NOT NULL AND a.user_id = p_user_id)
      OR (p_application_id IS NOT NULL AND a.application_id = p_application_id);

  UPDATE public.program_enrollments pe
     SET practical_hours_completed = v_total,
         total_hours_completed = coalesce(pe.theory_hours_completed, 0) + v_total,
         updated_at = now()
   WHERE pe.id IN (
     SELECT a.enrollment_id
       FROM public.apprentices a
      WHERE a.enrollment_id IS NOT NULL
        AND ( (p_user_id IS NOT NULL AND a.user_id = p_user_id)
           OR (p_application_id IS NOT NULL AND a.application_id = p_application_id) )
   );

  -- Students with approved entries but no apprentices row have no link
  -- for the update above to follow (live examples at the time of this
  -- migration: Edgar Hernandez, Corienne Meid, Pedro Carpintero, Austin
  -- Fletcher -- active enrollments reading 0 beside approved entries).
  -- Reach their active enrollment directly, scoped to the entry's
  -- program so one program's hours can never land on another's record.
  IF p_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.apprentices a
     WHERE (a.user_id = p_user_id)
        OR (p_application_id IS NOT NULL AND a.application_id = p_application_id)
  ) THEN
    UPDATE public.program_enrollments pe
       SET practical_hours_completed = v_total,
           total_hours_completed = coalesce(pe.theory_hours_completed, 0) + v_total,
           updated_at = now()
     WHERE (pe.user_id = p_user_id OR pe.student_id = p_user_id)
       AND (p_program_slug IS NULL OR pe.program_slug = p_program_slug)
       AND pe.status = 'active';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_recompute_apprentice_hours_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.recompute_apprentice_hours_totals(NEW.user_id, NEW.apprentice_application_id, NEW.program_slug);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_apprentice_hours_totals(OLD.user_id, OLD.apprentice_application_id, OLD.program_slug);
    RETURN OLD;
  END IF;

  -- UPDATE: recompute only when a totals-relevant field changed, so
  -- unrelated edits (notes, evaluations) do not churn the totals.
  IF NEW.status IS DISTINCT FROM OLD.status
     OR NEW.accepted_hours IS DISTINCT FROM OLD.accepted_hours
     OR NEW.hours_claimed IS DISTINCT FROM OLD.hours_claimed
     OR NEW.hours IS DISTINCT FROM OLD.hours
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.apprentice_application_id IS DISTINCT FROM OLD.apprentice_application_id
     OR NEW.program_slug IS DISTINCT FROM OLD.program_slug THEN
    PERFORM public.recompute_apprentice_hours_totals(NEW.user_id, NEW.apprentice_application_id, NEW.program_slug);
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.apprentice_application_id IS DISTINCT FROM OLD.apprentice_application_id THEN
      PERFORM public.recompute_apprentice_hours_totals(OLD.user_id, OLD.apprentice_application_id, OLD.program_slug);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_recompute_apprentice_hours_totals ON public.hour_entries;
CREATE TRIGGER trg_recompute_apprentice_hours_totals
AFTER INSERT OR UPDATE OR DELETE ON public.hour_entries
FOR EACH ROW EXECUTE FUNCTION public.tg_recompute_apprentice_hours_totals();

-- Retire the orphaned sync: no trigger, no callers anywhere in the repo,
-- and it cannot reach program_enrollments. Leaving it in place invites
-- the next repair to wire it as-is and re-ship the defect.
DROP FUNCTION IF EXISTS public.sync_apprentice_ojl_from_hour_entries();
