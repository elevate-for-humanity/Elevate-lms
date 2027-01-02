-- Route the course-video scheduler wake to the clean Admin service.
-- The Oct 8, 2026 migration (20261008155248) pointed
-- private.wake_course_video_worker at the elevate-admin-migration
-- run.app URL. That service is being retired in the clean-name
-- cutover; the clean elevate-admin service serves the same
-- /api/internal/videos/process-queue route. The pg_cron job
-- 'course-video-worker-every-minute' calls this function by name
-- and is unchanged. Verified live Dec 30, 2026: the production
-- function body still carried the -migration URL and the job is
-- active, firing every minute.
create or replace function private.wake_course_video_worker()
returns bigint
language sql
security invoker
set search_path = private, public, net, pg_temp
as $$
  select net.http_post(
    url := 'https://elevate-admin-aabnh2y32a-uc.a.run.app/api/internal/videos/process-queue',
    body := '{"maxJobs":1}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || public.get_platform_secret('CRON_SECRET'),
      'Content-Type', 'application/json'
    ),
    timeout_milliseconds := 60000
  );
$$;

revoke all on function private.wake_course_video_worker() from public, anon, authenticated;
