-- 20260809061259_enqueue_host_shop_application_review: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.enqueue_host_shop_application_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'submitted' THEN
    INSERT INTO public.review_queue (
      queue_type,
      subject_type,
      subject_id,
      priority,
      reasons,
      status,
      metadata,
      entity_type,
      entity_id,
      review_type
    )
    SELECT
      'host_shop_review',
      'host_shop_application',
      NEW.id,
      8,
      ARRAY[
        'Verify business/shop license, supervising professional license, liability insurance, workers compensation or exemption, EIN/W-9 identity record, worksite capacity, and program fit before approval.'
      ],
      'open',
      jsonb_build_object(
        'application_id', NEW.id,
        'shop_name', NEW.shop_name,
        'business_name', NEW.business_name,
        'contact_email', NEW.contact_email,
        'submitted_at', NEW.submitted_at
      ),
      'host_shop_application',
      NEW.id,
      'host_shop_compliance'
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.review_queue rq
      WHERE rq.subject_type = 'host_shop_application'
        AND rq.subject_id = NEW.id
        AND rq.status IN ('open', 'in_progress', 'escalated')
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enqueue_host_shop_application_review
  ON public.host_shop_applications;

CREATE TRIGGER trg_enqueue_host_shop_application_review
AFTER INSERT OR UPDATE OF status ON public.host_shop_applications
FOR EACH ROW
EXECUTE FUNCTION public.enqueue_host_shop_application_review();

COMMENT ON FUNCTION public.enqueue_host_shop_application_review()
IS 'Automatically creates one Admin review_queue item for each submitted Host Shop application.';
