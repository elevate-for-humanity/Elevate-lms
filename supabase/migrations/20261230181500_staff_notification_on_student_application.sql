-- Staff notification for student applications (2026-12-30 diagnosis).
--
-- The canonical notifyApplicationSubmission helper writes the
-- staff_notifications 'application_submitted' row, but only the
-- application_intake path (employer / program holder / staff) calls it.
-- Student applications land in public.applications from several producers
-- (marketing /api/applications route, PARIS interview, direct) and none of
-- them wrote that row, so student applications never appeared in the Admin
-- staff notification feed even though the applicant confirmation email and
-- the staff alert email were sent.
--
-- This trigger writes the same row at insert time for every genuine
-- student application, in the same shape the canonical helper writes:
-- type 'application_submitted', severity 'info', metadata carrying
-- application_id / application_type / applicant identity. Applications
-- Elizabeth creates herself in Admin (source 'manual-owner-assisted') and
-- rows already marked as duplicates do not raise a feed alert.

CREATE OR REPLACE FUNCTION public.notify_staff_application_submitted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  applicant_name text;
  program_label text;
BEGIN
  IF NEW.source IS DISTINCT FROM 'manual-owner-assisted'
     AND NEW.duplicate_of_application_id IS NULL THEN
    applicant_name := COALESCE(
      NULLIF(TRIM(COALESCE(NEW.full_name, '')), ''),
      NULLIF(TRIM(COALESCE(NEW.first_name, '') || ' ' || COALESCE(NEW.last_name, '')), ''),
      'Applicant'
    );
    program_label := COALESCE(
      NULLIF(NEW.program_name, ''),
      NULLIF(NEW.program_interest, ''),
      NULLIF(NEW.program_slug, ''),
      'a program'
    );
    INSERT INTO public.staff_notifications (type, title, message, severity, metadata)
    VALUES (
      'application_submitted',
      '[STUDENT APPLICATION] ' || applicant_name || ' — ' || program_label,
      applicant_name || ' (' || COALESCE(NEW.email, '') || ') submitted a student application. Reference: ' || NEW.id::text,
      'info',
      jsonb_build_object(
        'application_id', NEW.id,
        'application_type', 'student',
        'applicant_name', applicant_name,
        'applicant_email', NEW.email,
        'program_slug', NEW.program_slug,
        'source', NEW.source
      )
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_staff_application_submitted ON public.applications;
CREATE TRIGGER trg_notify_staff_application_submitted
  AFTER INSERT ON public.applications
  FOR EACH ROW EXECUTE FUNCTION public.notify_staff_application_submitted();
