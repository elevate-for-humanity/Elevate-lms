-- Resume Course Builder generation.
--
-- Migration 20260905120000 seeded
-- system_settings.course_builder_generation_paused = 'true' as a temporary
-- measure "while the single-authority architecture is deployed and
-- verified", with resuming left as "an explicit operator action". That
-- consolidation has landed (the parallel builder routes were retired to
-- their canonical replacements), but no writer for the key ever existed —
-- no admin page, route, or script could lift the pause, so Course Builder
-- generation stayed paused for everyone, admin included, and the builder
-- cron silently processed zero jobs.
--
-- This migration performs the resume. The toggle itself now lives on the
-- admin courses health surface (POST /api/admin/courses/health, backed by
-- setCourseBuilderGenerationControl), so the pause can be re-applied or
-- lifted through the product from here on.
insert into public.system_settings (key, value, updated_at)
values ('course_builder_generation_paused', 'false'::jsonb, now())
on conflict (key) do update
set value = excluded.value,
    updated_at = excluded.updated_at;
