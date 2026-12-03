-- Retire irrelevant learner requests without deleting submitted files or
-- rewriting approved, verified, or review-pending evidence.

CREATE OR REPLACE FUNCTION public.is_unrelated_learner_enrollment_document(
  enrollment_program text, document_type text
) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT lower(trim(coalesce(document_type, ''))) = 'itin_documentation'
    OR (
      lower(trim(coalesce(enrollment_program, ''))) IN (
        'barber-apprenticeship', 'cosmetology-apprenticeship',
        'esthetician-apprenticeship', 'nail-technician-apprenticeship'
      )
      AND lower(trim(coalesce(document_type, ''))) IN (
        'social_security_card', 'ssn_card',
        'drug_screen', 'drug_test', 'drug_screening', 'background_check',
        'cpr_card', 'immunizations', 'physical', 'physical_exam'
      )
    );
$$;

UPDATE public.apprentice_document_types
SET is_required = false
WHERE is_required
  AND public.is_unrelated_learner_enrollment_document(program_slug, document_type);

UPDATE public.enrollment_requirements er
SET status = 'not_applicable', updated_at = now()
FROM public.program_enrollments pe
LEFT JOIN public.programs p ON p.id = pe.program_id
WHERE pe.id = er.enrollment_id
  AND er.status IN ('pending', 'in_progress')
  AND er.evidence_url IS NULL
  AND public.is_unrelated_learner_enrollment_document(
    coalesce(p.slug, pe.program_slug), er.requirement_type
  );

CREATE OR REPLACE FUNCTION public.retire_unrelated_learner_enrollment_document()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  enrollment_program text;
BEGIN
  IF NEW.status NOT IN ('pending', 'in_progress') OR NEW.evidence_url IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT coalesce(p.slug, pe.program_slug) INTO enrollment_program
  FROM public.program_enrollments pe
  LEFT JOIN public.programs p ON p.id = pe.program_id
  WHERE pe.id = NEW.enrollment_id;

  IF FOUND AND public.is_unrelated_learner_enrollment_document(
    enrollment_program, NEW.requirement_type
  ) THEN
    NEW.status := 'not_applicable';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.retire_unrelated_learner_enrollment_document() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS retire_unrelated_learner_enrollment_document ON public.enrollment_requirements;
CREATE TRIGGER retire_unrelated_learner_enrollment_document
BEFORE INSERT OR UPDATE OF enrollment_id, requirement_type, status ON public.enrollment_requirements
FOR EACH ROW EXECUTE FUNCTION public.retire_unrelated_learner_enrollment_document();

-- Retain the existing secured verifier signature, ACLs, and wrapper.
CREATE OR REPLACE FUNCTION public.verify_enrollment_complete_internal(p_user_id uuid)
 RETURNS TABLE(requirement text, status text, verified boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_profile_ok           BOOLEAN := false;
  v_enrollment_signed    BOOLEAN := false;
  v_participation_signed BOOLEAN := false;
  v_ferpa_signed         BOOLEAN := false;
  v_handbook_ok          BOOLEAN := false;
  v_gov_id               BOOLEAN := false;
  v_ssn_card             BOOLEAN := false;
  v_ssn_required         BOOLEAN := true;
  v_transfer_hours       BOOLEAN := false;
  v_beauty_enrollment    BOOLEAN := false;
  v_transfer_required    BOOLEAN := true;
  v_orientation_ok       BOOLEAN := false;
  v_all_passed           BOOLEAN := false;
BEGIN
  SELECT (full_name IS NOT NULL AND phone IS NOT NULL AND email IS NOT NULL)
  INTO v_profile_ok FROM profiles WHERE id = p_user_id;

  SELECT (orientation_completed = true)
  INTO v_orientation_ok FROM profiles WHERE id = p_user_id;

  SELECT EXISTS(SELECT 1 FROM license_agreement_acceptances
    WHERE user_id = p_user_id AND agreement_type = 'enrollment')
  INTO v_enrollment_signed;

  SELECT EXISTS(SELECT 1 FROM license_agreement_acceptances
    WHERE user_id = p_user_id AND agreement_type = 'participation')
  INTO v_participation_signed;

  SELECT EXISTS(SELECT 1 FROM license_agreement_acceptances
    WHERE user_id = p_user_id AND agreement_type = 'ferpa')
  INTO v_ferpa_signed;

  SELECT EXISTS(SELECT 1 FROM handbook_acknowledgments
    WHERE user_id = p_user_id AND full_acknowledgment = true)
  INTO v_handbook_ok;

  SELECT EXISTS(SELECT 1 FROM public.documents
    WHERE user_id = p_user_id AND document_type = 'government_id')
  INTO v_gov_id;

  SELECT EXISTS(SELECT 1 FROM public.documents
    WHERE user_id = p_user_id AND document_type = 'social_security_card')
  INTO v_ssn_card;

  SELECT EXISTS (
    SELECT 1 FROM public.program_enrollments pe
    LEFT JOIN public.programs p ON p.id = pe.program_id
    WHERE (pe.user_id = p_user_id OR pe.student_id = p_user_id)
      AND public.is_unrelated_learner_enrollment_document(
        coalesce(p.slug, pe.program_slug), 'social_security_card'
      )
  ) INTO v_beauty_enrollment;

  -- The verifier approves onboarding rows for this learner in one call. A
  -- concurrent non-beauty onboarding enrollment retains its own existing rule.
  v_ssn_required := NOT v_beauty_enrollment OR EXISTS (
    SELECT 1 FROM public.program_enrollments pe
    LEFT JOIN public.programs p ON p.id = pe.program_id
    WHERE (pe.user_id = p_user_id OR pe.student_id = p_user_id)
      AND pe.enrollment_state = 'onboarding'
      AND NOT public.is_unrelated_learner_enrollment_document(
        coalesce(p.slug, pe.program_slug), 'social_security_card'
      )
  );

  IF v_beauty_enrollment THEN
    -- No transfer claim means no transfer-document task. Check all of this
    -- learner's enrollments so another positive claim cannot be hidden by a
    -- second beauty enrollment with zero hours.
    SELECT EXISTS (
      SELECT 1 FROM public.program_enrollments pe
      WHERE (pe.user_id = p_user_id OR pe.student_id = p_user_id)
        AND COALESCE(pe.transfer_hours, 0) > 0
    ) INTO v_transfer_required;

    IF v_transfer_required THEN
      SELECT EXISTS (
        SELECT 1 FROM public.documents d
        WHERE d.user_id = p_user_id
          AND d.document_type IN ('transfer_hours_documentation', 'transfer_hours')
          AND LOWER(COALESCE(NULLIF(d.verification_status, ''), d.status, ''))
              IN ('approved', 'verified', 'accepted')
      ) INTO v_transfer_hours;
    ELSE
      v_transfer_hours := true;
    END IF;
  ELSE
    -- Other programs retain their existing legacy verification contract.
    SELECT EXISTS(SELECT 1 FROM public.documents
      WHERE user_id = p_user_id AND document_type = 'transfer_hours')
    INTO v_transfer_hours;
  END IF;

  v_all_passed :=
    COALESCE(v_profile_ok, false)
    AND v_enrollment_signed AND v_participation_signed AND v_ferpa_signed
    AND v_handbook_ok
    AND v_gov_id AND (NOT v_ssn_required OR v_ssn_card) AND v_transfer_hours
    AND COALESCE(v_orientation_ok, false);

  IF v_all_passed THEN
    -- Qualify status: this function also returns an OUT parameter named status.
    UPDATE applications a SET status = 'approved', updated_at = NOW()
    WHERE a.user_id = p_user_id AND a.status = 'pending';

    UPDATE program_enrollments
    SET enrollment_state = 'approved', status = 'active', next_required_action = NULL
    WHERE user_id = p_user_id AND enrollment_state = 'onboarding';

    -- The BEFORE UPDATE approval trigger writes its NEW row below. Updating the
    -- same row here would cause a triggered-data-change error or recursion.
    -- Calls made outside a trigger retain the existing completion update.
    IF pg_trigger_depth() = 0 THEN
      UPDATE onboarding_progress
      SET is_complete = true, status = 'complete', completed_at = NOW()
      WHERE user_id = p_user_id;
    END IF;
  END IF;

  RETURN QUERY SELECT 'Profile complete'::TEXT, CASE WHEN COALESCE(v_profile_ok,false) THEN 'verified' ELSE 'missing' END, COALESCE(v_profile_ok,false);
  RETURN QUERY SELECT 'Enrollment agreement signed'::TEXT, CASE WHEN v_enrollment_signed THEN 'verified' ELSE 'missing' END, v_enrollment_signed;
  RETURN QUERY SELECT 'Participation agreement signed'::TEXT, CASE WHEN v_participation_signed THEN 'verified' ELSE 'missing' END, v_participation_signed;
  RETURN QUERY SELECT 'FERPA consent signed'::TEXT, CASE WHEN v_ferpa_signed THEN 'verified' ELSE 'missing' END, v_ferpa_signed;
  RETURN QUERY SELECT 'Student handbook acknowledged'::TEXT, CASE WHEN v_handbook_ok THEN 'verified' ELSE 'missing' END, v_handbook_ok;
  RETURN QUERY SELECT 'Government ID uploaded'::TEXT, CASE WHEN v_gov_id THEN 'verified' ELSE 'missing' END, v_gov_id;
  IF v_ssn_required THEN
    RETURN QUERY SELECT 'Social Security card uploaded'::TEXT,
      CASE WHEN v_ssn_card THEN 'verified' ELSE 'missing' END, v_ssn_card;
  END IF;
  RETURN QUERY SELECT 'Transfer hours documentation'::TEXT,
    CASE WHEN NOT v_transfer_required THEN 'not_applicable'
         WHEN v_transfer_hours THEN 'verified' ELSE 'missing' END,
    v_transfer_hours;
  RETURN QUERY SELECT 'Orientation completed'::TEXT, CASE WHEN COALESCE(v_orientation_ok,false) THEN 'verified' ELSE 'missing' END, COALESCE(v_orientation_ok,false);
  RETURN QUERY SELECT 'ALL REQUIREMENTS MET'::TEXT, CASE WHEN v_all_passed THEN 'APPROVED' ELSE 'INCOMPLETE' END, v_all_passed;
END;
$function$;
