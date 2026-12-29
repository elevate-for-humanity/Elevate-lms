-- 20261101035758_prevent_monitor_writes_requeuing_pending_course_jobs: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.consume_ultimate_media_wakeup()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $function$
BEGIN
  IF NEW.payload->'autopilot' IS NOT NULL AND NEW.pending_dependency_resume IS NULL THEN
    RETURN NEW;
  END IF;
  -- Monitoring, heartbeat, and metadata-only writes must never requeue work.
  IF OLD.pending_dependency_resume IS NOT NULL
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status <> 'running' THEN
    IF EXISTS(SELECT 1 FROM public.ultimate_course_builds WHERE id=NEW.build_id AND status='published') THEN
      NEW.pending_dependency_resume := NULL;
      NEW.status := 'completed';
      NEW.lease_owner := NULL;
      NEW.lease_expires_at := NULL;
      NEW.last_error := NULL;
      RETURN NEW;
    END IF;
    NEW.status := 'queued';
    NEW.payload := OLD.pending_dependency_resume;
    NEW.pending_dependency_resume := NULL;
    NEW.attempts := 0;
    NEW.available_at := now();
    NEW.lease_owner := NULL;
    NEW.lease_expires_at := NULL;
    NEW.last_error := NULL;
    UPDATE public.ultimate_course_builds SET status='queued',updated_at=now() WHERE id=NEW.build_id;
  ELSIF NEW.status='failed' AND OLD.status <> 'failed' THEN
    UPDATE public.ultimate_course_builds SET status='blocked',current_step='selective_repair',updated_at=now()
    WHERE id=NEW.build_id AND status <> 'published';
  END IF;
  RETURN NEW;
END
$function$;
