-- Instructor weekly schedule + weekly teaching checklist (Dec 14, 2026).
--
-- Backs the Program Holder "Weekly Schedule & Checklist" page and the
-- student-facing "My Instructor & Class Times" view:
--   * instructor_weekly_schedules — one recurring weekly rhythm per
--     program holder (lecture, live Q&A / office hour, personal check-in
--     day, progress-review day).
--   * instructor_weekly_checklist_items — the five required weekly
--     teaching actions, stored per holder per week (week_start is the
--     Monday of the week), so Elevate can see whether each week's
--     requirements were met.
--
-- Access is service-role only. Every read and write goes through API
-- routes / server components that first resolve the program-holder
-- context (requireProgramHolder) or the student's own enrollments, so
-- RLS stays enabled with no anon/authenticated policies — the same
-- pattern as program_holder_meetings.

create table if not exists public.instructor_weekly_schedules (
  id uuid primary key default gen_random_uuid(),
  program_holder_id uuid not null references public.program_holders(id) on delete cascade,
  lecture_weekday smallint not null check (lecture_weekday between 0 and 6),
  lecture_time time not null,
  lecture_duration_minutes integer not null default 60
    check (lecture_duration_minutes between 15 and 240),
  lecture_mode text not null default 'live'
    check (lecture_mode in ('live', 'recorded')),
  qa_weekday smallint not null check (qa_weekday between 0 and 6),
  qa_time time not null,
  qa_duration_minutes integer not null default 60
    check (qa_duration_minutes between 15 and 240),
  qa_location text,
  checkin_weekday smallint not null check (checkin_weekday between 0 and 6),
  review_weekday smallint not null check (review_weekday between 0 and 6),
  timezone text not null default 'America/Indiana/Indianapolis',
  notes text,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (program_holder_id)
);

create table if not exists public.instructor_weekly_checklist_items (
  id uuid primary key default gen_random_uuid(),
  program_holder_id uuid not null references public.program_holders(id) on delete cascade,
  week_start date not null,
  item_key text not null,
  done boolean not null default false,
  done_at timestamptz,
  note text,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (program_holder_id, week_start, item_key)
);

create index if not exists instructor_weekly_checklist_items_holder_week_idx
  on public.instructor_weekly_checklist_items (program_holder_id, week_start);

alter table public.instructor_weekly_schedules enable row level security;
alter table public.instructor_weekly_checklist_items enable row level security;
