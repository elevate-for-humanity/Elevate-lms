-- Dec 7, 2026 (program-pages sweep P1/P2): three programs' DB rows carried
-- stale seed values that disagreed with their published program records —
-- the detail pages (static) said one thing, the index (DB) another.
-- Backfill the DB from the published records, which are the pricing
-- authority: IT Help Desk $2,800 / 8 weeks, Cybersecurity Analyst
-- $4,200 / 12 weeks, Project Management $2,000 / 6 weeks.
-- Guarded: only fills values that are currently different, and only for
-- these three slugs.

UPDATE public.programs
SET tuition = 2800, duration_weeks = 8, estimated_weeks = 8
WHERE slug = 'it-help-desk'
  AND (tuition IS DISTINCT FROM 2800 OR duration_weeks IS DISTINCT FROM 8);

UPDATE public.programs
SET tuition = 4200, duration_weeks = 12, estimated_weeks = 12
WHERE slug = 'cybersecurity-analyst'
  AND (tuition IS DISTINCT FROM 4200 OR duration_weeks IS DISTINCT FROM 12);

UPDATE public.programs
SET tuition = 2000, duration_weeks = 6, estimated_weeks = 6
WHERE slug = 'project-management'
  AND (tuition IS DISTINCT FROM 2000 OR duration_weeks IS DISTINCT FROM 6);

-- Bookkeeping (P2): the program page exists and shows the outline with
-- enrollment closed, but the DB row failed the published/active checks, so
-- the /programs index omitted it entirely and no price showed anywhere.
-- Publish the row with its canonical title and price. Enrollment stays
-- closed: 'bookkeeping' remains in WITHDRAWN_PROGRAM_SLUGS, which the
-- enrollment surfaces consult and the index does not.
UPDATE public.programs
SET published = true,
    is_active = true,
    status = 'published',
    title = 'Financial Literacy/Bookkeeping',
    tuition = 4925,
    duration_weeks = 8,
    estimated_weeks = 8
WHERE slug = 'bookkeeping';
