-- Optional transfer paperwork must not block beauty learners who claim no hours.
-- Replace the existing verifier and its completion trigger: authorization wrappers
-- and EXECUTE ACLs remain in place. Applying this migration does not run the verifier
-- or modify any learner, approval, payment, document, or transfer-hour record.
DO $guard$
BEGIN
  IF to_regprocedure('public.verify_enrollment_complete_internal(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Existing secured enrollment verifier is required';
  END IF;
  IF to_regprocedure('public.trg_check_enrollment_approval()') IS NULL THEN
    RAISE EXCEPTION 'Existing secured enrollment approval trigger is required';
  END IF;
END;
$guard$;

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
    WHERE (pe.user_id = p_user_id OR pe.student_id = p_user_id)
      AND pe.program_slug IN (
        'barber-apprenticeship', 'cosmetology-apprenticeship',
        'esthetician-apprenticeship', 'nail-technician-apprenticeship'
      )
  ) INTO v_beauty_enrollment;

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
    AND v_gov_id AND v_ssn_card AND v_transfer_hours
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
  RETURN QUERY SELECT 'Social Security card uploaded'::TEXT, CASE WHEN v_ssn_card THEN 'verified' ELSE 'missing' END, v_ssn_card;
  RETURN QUERY SELECT 'Transfer hours documentation'::TEXT,
    CASE WHEN NOT v_transfer_required THEN 'not_applicable'
         WHEN v_transfer_hours THEN 'verified' ELSE 'missing' END,
    v_transfer_hours;
  RETURN QUERY SELECT 'Orientation completed'::TEXT, CASE WHEN COALESCE(v_orientation_ok,false) THEN 'verified' ELSE 'missing' END, COALESCE(v_orientation_ok,false);
  RETURN QUERY SELECT 'ALL REQUIREMENTS MET'::TEXT, CASE WHEN v_all_passed THEN 'APPROVED' ELSE 'INCOMPLETE' END, v_all_passed;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_check_enrollment_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_all_passed BOOLEAN := false;
BEGIN
  IF NEW.profile_completed = true
     AND NEW.agreements_completed = true
     AND NEW.handbook_acknowledged = true
     AND NEW.documents_uploaded = true
     AND (OLD.is_complete IS DISTINCT FROM true)
  THEN
    SELECT check_result.verified INTO v_all_passed
    FROM public.verify_enrollment_complete(NEW.user_id) AS check_result
    WHERE check_result.requirement = 'ALL REQUIREMENTS MET';

    IF v_all_passed THEN
      NEW.is_complete := true;
      NEW.status := 'complete';
      NEW.completed_at := NOW();
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
