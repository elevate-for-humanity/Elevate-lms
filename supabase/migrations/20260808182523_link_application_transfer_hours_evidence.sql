-- 20260808182523_link_application_transfer_hours_evidence: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.link_staged_transfer_hours_evidence()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  evidence_record public.documents%ROWTYPE;
  program_key text;
BEGIN
  IF COALESCE(NEW.transfer_hours_claimed, 0) <= 0 THEN
    RETURN NEW;
  END IF;

  program_key := COALESCE(NULLIF(NEW.program_slug, ''), NEW.program_interest);

  SELECT d.*
    INTO evidence_record
  FROM public.documents d
  WHERE d.application_id IS NULL
    AND d.document_type = 'transfer_hours_evidence'
    AND lower(COALESCE(d.metadata->>'normalized_email', '')) = lower(trim(NEW.email))
    AND COALESCE(d.metadata->>'program_slug', '') = program_key
    AND d.created_at >= now() - interval '24 hours'
  ORDER BY d.created_at DESC
  LIMIT 1;

  IF evidence_record.id IS NULL THEN
    RETURN NEW;
  END IF;

  UPDATE public.documents
  SET application_id = NEW.id,
      owner_type = 'application',
      owner_id = NEW.id,
      metadata = COALESCE(metadata, '{}'::jsonb)
        || jsonb_build_object(
             'staged', false,
             'linked_at', now(),
             'application_id', NEW.id,
             'hours_claimed', NEW.transfer_hours_claimed
           ),
      updated_at = now()
  WHERE id = evidence_record.id;

  INSERT INTO public.review_queue (
    queue_type,
    subject_type,
    subject_id,
    priority,
    reasons,
    status,
    metadata
  )
  SELECT
    'transcript_review',
    'document',
    evidence_record.id,
    8,
    ARRAY[
      format(
        'Applicant claims %s transfer hours. Verify uploaded evidence before awarding credit.',
        NEW.transfer_hours_claimed
      )
    ],
    'open',
    jsonb_build_object(
      'application_id', NEW.id,
      'document_type', 'transfer_hours_evidence',
      'hours_claimed', NEW.transfer_hours_claimed
    )
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.review_queue rq
    WHERE rq.subject_type = 'document'
      AND rq.subject_id = evidence_record.id
      AND rq.status IN ('open', 'in_progress', 'escalated')
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_link_staged_transfer_hours_evidence ON public.applications;
CREATE TRIGGER trg_link_staged_transfer_hours_evidence
AFTER INSERT ON public.applications
FOR EACH ROW
EXECUTE FUNCTION public.link_staged_transfer_hours_evidence();

COMMENT ON FUNCTION public.link_staged_transfer_hours_evidence()
IS 'Links staged transfer-hours evidence to a newly submitted apprenticeship application and queues it for staff verification.';
