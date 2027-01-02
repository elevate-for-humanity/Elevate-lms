-- 20260818014057_configure_esb_hero_cta: record of the migration applied to production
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

update public.course_visual_assets visual
set metadata = coalesce(visual.metadata, '{}'::jsonb) || jsonb_build_object(
      'autoplay', true,
      'muted', true,
      'loop', true,
      'brand', 'Elevate for Humanity',
      'cta_label', 'Start Elevate ESB'
    ),
    updated_at = now()
from public.courses course
where visual.course_id = course.id
  and visual.placement = 'hero'
  and course.slug in ('entrepreneurship','cert-prep-esb-us-v2','cert-prep-esb-universal');
