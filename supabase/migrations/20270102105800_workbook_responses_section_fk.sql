-- Re-assert the responses -> sections foreign key (Dec 20, 2026).
--
-- The founding migration (20261028003222) created
-- digital_workbook_responses.section_id as a plain REFERENCES
-- digital_workbook_sections(id) — RESTRICT by default — so under the
-- migrated schema a workbook section that has learner answers can never
-- be deleted, and an answer can never point at a missing section.
--
-- Production drifted from that schema: a learner's saved workbook answers
-- (Crystal Simms, Bookkeeping — a response row at version 142, last saved
-- Dec 17, 2026) were found orphaned, their section_id matching no current
-- section, after the workbook's sections were replaced through the
-- out-of-band admin import channel. That replacement is physically
-- impossible while this FK is present and enforced, so production must be
-- missing it (dropped, or bypassed during a restore).
--
-- This migration re-adds the constraint ONLY if no equivalent FK exists,
-- and adds it NOT VALID so it cannot fail on any already-orphaned rows:
-- Postgres still enforces a NOT VALID foreign key for every new insert,
-- update and delete, so no new orphan can be created from this point on.
-- After the orphan re-link sweep confirms zero orphaned responses
-- (LEFT JOIN digital_workbook_sections ... WHERE sections.id IS NULL),
-- run:
--   ALTER TABLE public.digital_workbook_responses
--     VALIDATE CONSTRAINT digital_workbook_responses_section_id_fk;
-- to close the constraint fully. Re-linking never rewrites answer text:
-- orphaned rows are re-keyed in place (section_id only), preserving
-- answers, reviewed, version and updated_at byte-for-byte.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'public.digital_workbook_responses'::regclass
      AND c.contype = 'f'
      AND a.attname = 'section_id'
      AND c.confrelid = 'public.digital_workbook_sections'::regclass
  ) THEN
    ALTER TABLE public.digital_workbook_responses
      ADD CONSTRAINT digital_workbook_responses_section_id_fk
      FOREIGN KEY (section_id)
      REFERENCES public.digital_workbook_sections(id)
      ON DELETE RESTRICT
      NOT VALID;
  END IF;
END $$;
