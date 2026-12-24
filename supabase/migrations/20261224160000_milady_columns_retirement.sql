-- Milady column retirement (owner ruling, Dec 24, 2026: Milady is
-- retired entirely; Prestige Elevation's own path replaces it).
-- The code sweep landed on fix/milady-retirement-20261224 (no code on
-- main reads any of these columns — grep-verified in
-- milady-retirement-20261224.md §6.1). This migration retires the six
-- orphaned milady_* columns WITH that code landing, never blind ahead
-- of it.
--
-- Live-data census at authoring (Dec 24, 2026, production read-back):
--   applications.milady_status: 627 non-null, ALL 'not_applicable'
--   student_onboarding.milady_orientation_completed: 2 non-null,
--     both false, milady_orientation_completed_at NULL on both
--   program_enrollments.milady_enrolled_at: 0 non-null
--   barber_subscriptions.milady_email_sent_at: 0 non-null
--   ecr_snapshots.milady_data: 0 non-null
-- The populated values are archived verbatim below before the drop —
-- the same snapshot-before-drop pattern the queue drop used
-- (milady-retirement-20261224/queue-rows-before-drop.json) — so nothing
-- is silently discarded.

create table if not exists public.milady_status_archive (
  application_id uuid primary key,
  milady_status text not null,
  archived_at timestamptz not null default now()
);
insert into public.milady_status_archive (application_id, milady_status)
select id, milady_status from public.applications
where milady_status is not null
on conflict (application_id) do nothing;

create table if not exists public.milady_onboarding_archive (
  onboarding_id uuid primary key,
  milady_orientation_completed boolean,
  milady_orientation_completed_at timestamptz,
  archived_at timestamptz not null default now()
);
insert into public.milady_onboarding_archive (
  onboarding_id, milady_orientation_completed, milady_orientation_completed_at)
select id, milady_orientation_completed, milady_orientation_completed_at
from public.student_onboarding
where milady_orientation_completed is not null
   or milady_orientation_completed_at is not null
on conflict (onboarding_id) do nothing;

-- The onboarding trigger's milady leg reads the two onboarding columns;
-- it is rewritten without that leg (everything else byte-identical to
-- the live definition read back Dec 24, 2026).
create or replace function public.update_student_onboarding_updated_at()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
BEGIN
  NEW.updated_at = now();

  -- Set completion timestamps
  IF NEW.handbook_reviewed = true AND OLD.handbook_reviewed = false THEN
    NEW.handbook_reviewed_at = now();
  END IF;

  IF NEW.ai_instructor_met = true AND OLD.ai_instructor_met = false THEN
    NEW.ai_instructor_met_at = now();
  END IF;

  IF NEW.shop_placed = true AND OLD.shop_placed = false THEN
    NEW.shop_placed_at = now();
  END IF;

  RETURN NEW;
END;
$function$;

alter table public.applications drop column if exists milady_status;
alter table public.program_enrollments drop column if exists milady_enrolled_at;
alter table public.barber_subscriptions drop column if exists milady_email_sent_at;
alter table public.ecr_snapshots drop column if exists milady_data;
alter table public.student_onboarding drop column if exists milady_orientation_completed;
alter table public.student_onboarding drop column if exists milady_orientation_completed_at;
