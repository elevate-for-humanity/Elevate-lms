BEGIN;
-- ===========================================================================
-- PART B — Workbook tables
-- Source M1: supabase/migrations/20261028003222_digital_workbook_
-- account_saves.sql (founding migration, verbatim apart from the flagged
-- IF NOT EXISTS adaptations). One column arrives later, from M3.
--
-- FK prerequisites, already staged in QA: public.programs (M1:
-- digital_workbooks.program_id), public.course_lessons (Part A; M1:
-- digital_workbook_sections.lesson_id), auth.users (M1:
-- digital_workbook_responses.user_id).
-- ===========================================================================

-- Digital workbooks are program resources, separate from graded LMS assessments.
-- Saving a response never awards attendance, hours, a signature or course credit.
-- [Adaptation: IF NOT EXISTS added to CREATE TABLE / CREATE INDEX.]
CREATE TABLE IF NOT EXISTS public.digital_workbooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slug text NOT NULL UNIQUE,
 title text NOT NULL,
 program_id uuid NOT NULL REFERENCES public.programs(id),
 cover_image text NOT NULL,
 source_library_id text NOT NULL,
 is_active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS digital_workbooks_program_idx ON public.digital_workbooks(program_id);
CREATE TABLE IF NOT EXISTS public.digital_workbook_sections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workbook_id uuid NOT NULL REFERENCES public.digital_workbooks(id),
 section_number integer NOT NULL CHECK(section_number>0),
 title text NOT NULL,
 unit text NOT NULL,
 pdf_page integer NOT NULL,
 prompts jsonb NOT NULL CHECK(jsonb_typeof(prompts)='array' AND jsonb_array_length(prompts)=3),
 lesson_id uuid REFERENCES public.course_lessons(id),
 UNIQUE(workbook_id,section_number)
);
CREATE INDEX IF NOT EXISTS digital_workbook_sections_lesson_idx ON public.digital_workbook_sections(lesson_id);
CREATE TABLE IF NOT EXISTS public.digital_workbook_responses (
 user_id uuid NOT NULL REFERENCES auth.users(id),
 section_id uuid NOT NULL REFERENCES public.digital_workbook_sections(id),
 answers jsonb NOT NULL DEFAULT '{}',
 reviewed boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,section_id),
 CHECK(jsonb_typeof(answers)='object' AND octet_length(answers::text)<=60000
   AND answers - ARRAY['notes','practice1','practice2','practice3','nextGoal'] = '{}'::jsonb
   AND jsonb_path_query_array(answers,'$.* ? (@.type() != "string")')='[]'::jsonb)
);
CREATE INDEX IF NOT EXISTS digital_workbook_responses_section_idx ON public.digital_workbook_responses(section_id);

-- Source M3 (supabase/migrations/20261028031137_workbook_original_pdf_
-- delivery.sql), column statement verbatim. The same migration's
-- storage-bucket guard and pdf_storage_path backfill are NOT staged:
-- the guard is a storage prerequisite and the backfill is data.
ALTER TABLE public.digital_workbooks ADD COLUMN IF NOT EXISTS pdf_storage_path text;

COMMIT;
