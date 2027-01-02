-- 20260901134144_restore_cosmetology_course_seat_time: record of the migration applied to production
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

-- Restore the canonical Cosmetology course's self-paced instructional duration
-- after governance temporarily copied the linked apprenticeship program total.
-- Registered RTI and OJL requirements remain in their standards records.

update public.courses c
set duration_hours = lesson_time.duration_hours,
    updated_at = now()
from (
  select course_id, round(sum(duration_minutes)::numeric / 60.0, 2) as duration_hours
  from public.course_lessons
  where duration_minutes is not null
  group by course_id
) lesson_time
where c.id = lesson_time.course_id
  and c.slug = 'cosmetology-apprenticeship'
  and lesson_time.duration_hours > 0;
