-- Barber workbook: add the missing workbook section for lesson 14,
-- "Maintain client information or service records" (course_lessons
-- eebff1e7-005a-4542-862b-4c02dad120be, slug barber-m, Prestige Barber
-- Course 2c723bfa-8c40-4acc-b961-98d917710ffc). The Prestige Elevation
-- Barbering Apprenticeship Workbook (2796d4d5-8dbc-4223-aec0-17cf640c2918)
-- carried 50 sections covering 13 of the 14 lessons; this section closes
-- the coverage hole in the workbook's own pattern: one section row linked
-- by lesson_id, plus the matching workbook_instruction entry appended to
-- the lesson's resources (the pair every other lesson/section carries).
--
-- Section numbering: appended as section 51. The existing 50 sections are
-- the printed book's own numbering and page map; renumbering them would
-- falsify their mapping to the stored PDF, so the new section appends
-- instead of inserting into Module 7's sequence.
--
-- pdf_page: the new section is an LMS companion section and is not printed
-- in the stored book, so it points at the book page that treats its
-- subject most directly: page 88, the "Pricing, Tipping & Financial
-- Basics" page whose worked record example (date, service, agreed price,
-- payment method, amount received, receipt reference) is the book's
-- service-record treatment this section extends. No page beyond the
-- book's verified map (6-104) is claimed.
--
-- The section and the lesson resource are written in one statement.
-- A fresh CI database without the referenced workbook or lesson is a no-op.

WITH added_section AS (
INSERT INTO public.digital_workbook_sections (
  id, workbook_id, section_number, title, unit, pdf_page, prompts, lesson_id
)
SELECT
  '1dc23c79-56b6-4529-a174-e4e6d1a41d65',
  '2796d4d5-8dbc-4223-aec0-17cf640c2918',
  51,
  'Maintaining Client Information & Service Records',
  'Module 7: Professional & Business Skills',
  88,
  $json$["Build a fictional client service record for one visit: the date, the agreed service, relevant observations written in factual language, the products actually used, the fee charged, and the appointment or receipt reference that makes the entry traceable.", "Correct one entry in that record the documented way: show the original entry, the corrected entry, and how an authorized reviewer can still identify what was first written and why it changed.", "List who may access a client record in your shop, the details that must never be written into one — payment credentials and unsupported diagnoses among them — and where the shop's actual retention policy is found."]$json$::jsonb,
  'eebff1e7-005a-4542-862b-4c02dad120be'
WHERE EXISTS (
    SELECT 1 FROM public.digital_workbooks
    WHERE id = '2796d4d5-8dbc-4223-aec0-17cf640c2918'
  )
  AND EXISTS (
    SELECT 1 FROM public.course_lessons
    WHERE id = 'eebff1e7-005a-4542-862b-4c02dad120be'
      AND course_id = '2c723bfa-8c40-4acc-b961-98d917710ffc'
      AND slug = 'barber-m'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.digital_workbook_sections
    WHERE workbook_id = '2796d4d5-8dbc-4223-aec0-17cf640c2918'
      AND lesson_id = 'eebff1e7-005a-4542-862b-4c02dad120be'
  )
RETURNING id
)
UPDATE public.course_lessons
SET resources = COALESCE(resources, '[]'::jsonb) || $json$[{"type": "workbook_instruction", "unit": "Module 7: Professional & Business Skills", "recap": "A client record is accurate, factual, traceable and protected: date, agreed work, observations, products, fee and reference — corrected openly, never rewritten.", "title": "Maintaining Client Information & Service Records", "example": "For a fictional client, a clear dated entry states: agreed classic taper with retained top length, shear work on the upper section, the actual styling product used, and the approved $35 service fee, linked to the appointment reference — with no payment credentials copied into the record.", "prompts": ["Build a fictional client service record for one visit: the date, the agreed service, relevant observations written in factual language, the products actually used, the fee charged, and the appointment or receipt reference that makes the entry traceable.", "Correct one entry in that record the documented way: show the original entry, the corrected entry, and how an authorized reviewer can still identify what was first written and why it changed.", "List who may access a client record in your shop, the details that must never be written into one — payment credentials and unsupported diagnoses among them — and where the shop's actual retention policy is found."], "sources": [], "teaching": "A useful client record lets an authorized barber understand the agreed service and what happened at the visit. Record the date, relevant consultation observations in factual language, the work performed, the products used and the fee charged, linked to an appointment or receipt reference so the entry can be traced. Describe an observation without inventing a medical diagnosis, and never record payment credentials or other details the service does not need. Correct an entry by documenting the change so the original remains identifiable — never rewrite a record to force a match. Keep records in the shop's authorized system, accessible only to authorized people, and retain them under the shop's actual authorized policy, which you verify rather than guess.", "lesson_id": "eebff1e7-005a-4542-862b-4c02dad120be", "section_id": "1dc23c79-56b6-4529-a174-e4e6d1a41d65", "workbook_slug": "prestige-elevation-barbering", "section_number": 51, "previous_lesson_id": null, "source_blueprint_lesson": "barber-lesson-51"}]$json$::jsonb
WHERE id = 'eebff1e7-005a-4542-862b-4c02dad120be'
  AND course_id = '2c723bfa-8c40-4acc-b961-98d917710ffc'
  AND slug = 'barber-m'
  AND (
    EXISTS (SELECT 1 FROM added_section WHERE id = '1dc23c79-56b6-4529-a174-e4e6d1a41d65')
    OR EXISTS (
      SELECT 1 FROM public.digital_workbook_sections
      WHERE id = '1dc23c79-56b6-4529-a174-e4e6d1a41d65'
        AND workbook_id = '2796d4d5-8dbc-4223-aec0-17cf640c2918'
        AND lesson_id = 'eebff1e7-005a-4542-862b-4c02dad120be'
        AND section_number = 51
        AND title = 'Maintaining Client Information & Service Records'
        AND pdf_page = 88
    )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(resources, '[]'::jsonb)) AS entry
    WHERE entry ->> 'type' = 'workbook_instruction'
      AND entry ->> 'section_id' = '1dc23c79-56b6-4529-a174-e4e6d1a41d65'
  );
