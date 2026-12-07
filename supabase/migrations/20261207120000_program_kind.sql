-- Dec 7, 2026 platform sweep fix (item 7): one canonical program list.
--
-- The application surfaces disagreed because nothing in the data model
-- distinguished a PROGRAM from a short course: the published-programs query
-- returned every row (including partner short courses such as CPR
-- certification and TB validation), and lib/programs/load-program-catalog.ts
-- hard-coded program_type = 'program' for all of them. PARIS therefore
-- offered ~73 "programs" including short courses, while the standard form
-- hard-coded 12 and the public catalog showed the DB titles.
--
-- This migration adds the missing distinction. Existing rows default to
-- 'program'; the known partner short courses are backfilled. New short
-- courses must be inserted with kind = 'short_course' (or 'microcourse').

ALTER TABLE public.programs
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'program';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'programs_kind_check'
  ) THEN
    ALTER TABLE public.programs
      ADD CONSTRAINT programs_kind_check
      CHECK (kind IN ('program', 'short_course', 'microcourse'));
  END IF;
END $$;

-- Partner short courses (see supabase/migrations/
-- 20260912150000_complete_partner_program_catalog_relations.sql and
-- lib/partners/enchanted-hearts.ts): one-session certifications, skills labs
-- and remediation modules — offerings, not programs an applicant enrolls in
-- through the application program question.
UPDATE public.programs
SET kind = 'short_course'
WHERE slug IN (
  'enchanted-hearts-cpr-certification',
  'enchanted-hearts-cpr-instructor',
  'enchanted-hearts-tb-validation',
  'enchanted-hearts-skills-lab',
  'enchanted-hearts-qma-insulin',
  'enchanted-hearts-cna-qma-remediation',
  'cpr-first-aid'
)
AND kind = 'program';

COMMENT ON COLUMN public.programs.kind IS
  'Canonical offering kind: program | short_course | microcourse. Application program questions list kind = program only (Dec 7, 2026).';
