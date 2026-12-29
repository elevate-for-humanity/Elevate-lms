-- 20261019113959_prevent_admin_cancelled_cosmetology_video_job_retries: record of the migration applied to production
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

create or replace function public.prevent_cancelled_cosmetology_video_retry() returns trigger language plpgsql set search_path to 'pg_catalog','public' as $fn$
begin
 if old.course_id='9ca9fb50-7119-46ea-ab81-9b0193c29c31'::uuid and old.error_message like '%ADMIN_CANCELLED_NO_RETRY_2026_10_19%' then
   if new.status is distinct from 'failed' or new.next_retry_at is not null then
     raise exception 'ADMIN_CANCELLED_VIDEO_JOB_RETRY_PROHIBITED:%',old.id;
   end if;
 end if;
 return new;
end;$fn$;
drop trigger if exists trg_prevent_cancelled_cosmetology_video_retry on public.video_jobs;
create trigger trg_prevent_cancelled_cosmetology_video_retry before update on public.video_jobs for each row execute function public.prevent_cancelled_cosmetology_video_retry();
