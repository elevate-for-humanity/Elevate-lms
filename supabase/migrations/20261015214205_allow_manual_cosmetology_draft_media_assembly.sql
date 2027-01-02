-- 20261015214205_allow_manual_cosmetology_draft_media_assembly: record of the migration applied to production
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

CREATE OR REPLACE FUNCTION public.enforce_credential_lesson_media_completion()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public','pg_temp' AS $fn$
DECLARE v_profile text; v_job_status text; v_review_status text; v_job_url text;
BEGIN
 SELECT compliance_profile_key INTO v_profile FROM public.courses WHERE id=new.course_id;
 IF v_profile IS NULL OR v_profile='internal_basic' THEN RETURN new; END IF;
 -- Manual assembly: allow edits to unpublished, unapproved draft cosmetology lessons,
 -- including recovery of MP4 references, without requiring a video_jobs approval.
 -- Certification/publication checks remain unchanged.
 IF new.course_id='9ca9fb50-7119-46ea-ab81-9b0193c29c31'::uuid
    AND new.status='draft' AND new.approved IS DISTINCT FROM true
    AND new.is_published IS DISTINCT FROM true
    AND new.published_at IS NULL
 THEN RETURN new; END IF;
 IF (new.generation_status IN ('generated','verification_ready','certificate_ready','approved','complete','completed','published') OR new.approved=true OR new.is_published=true OR new.status='published') THEN
  IF new.video_job_id IS NULL THEN RAISE EXCEPTION 'CREDENTIAL_LESSON_PRIMARY_VIDEO_JOB_REQUIRED:%',new.slug; END IF;
  SELECT status,review_status,video_url INTO v_job_status,v_review_status,v_job_url
   FROM public.video_jobs WHERE id=new.video_job_id AND lesson_id=new.id AND course_id=new.course_id AND asset_kind='lesson' AND asset_key IS NULL;
  IF v_job_status IS DISTINCT FROM 'complete' OR v_review_status IS DISTINCT FROM 'approved'
   OR nullif(trim(coalesce(v_job_url,'')),'') IS NULL
   OR new.video_status IS DISTINCT FROM 'complete'
   OR new.media_quality_status IS DISTINCT FROM 'approved'
   OR nullif(trim(coalesce(new.video_url,'')),'') IS NULL
  THEN RAISE EXCEPTION 'CREDENTIAL_LESSON_MEDIA_NOT_APPROVED:%',new.slug; END IF;
 END IF;
 RETURN new;
END
$fn$;
