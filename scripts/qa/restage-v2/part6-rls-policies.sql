BEGIN;
-- ===========================================================================
-- PART D — RLS, grants and policies for the workbook tables
-- RLS enablement and table grants: M1, verbatim.
-- Policies: each policy is staged in its final form that can be created
-- against the staged helpers; the amendment chain for each is noted.
-- [Adaptation: every CREATE POLICY is preceded by DROP POLICY IF EXISTS,
-- the pattern M2 onward uses in source; M1 creates its policies bare.]
-- ===========================================================================

ALTER TABLE public.digital_workbooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digital_workbook_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.digital_workbook_responses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.digital_workbooks,public.digital_workbook_sections,public.digital_workbook_responses FROM anon,authenticated;
GRANT SELECT ON public.digital_workbooks,public.digital_workbook_sections TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.digital_workbook_responses TO authenticated;
GRANT ALL ON public.digital_workbooks,public.digital_workbook_sections,public.digital_workbook_responses TO service_role;

-- workbook_assigned_read — M1 form (verbatim).
-- DELTA: M2 (20261028022303) widened this policy with
-- "OR rpc_private.workbook_purchase_access(id)". That call cannot be
-- created in QA (store tables not staged — see Part C), so the M1 form
-- is staged and the M2 widening is registered as a prerequisite in
-- STAGING-NOTES.md.
DROP POLICY IF EXISTS workbook_assigned_read ON public.digital_workbooks;
CREATE POLICY workbook_assigned_read ON public.digital_workbooks FOR SELECT TO authenticated
 USING(is_active AND (rpc_private.workbook_program_access(program_id) OR (SELECT rpc_private.workbook_admin_read())));

-- workbook_section_assigned_read — FINAL production form.
-- Chain: M1 created it with a paced-lesson gate
-- (rpc_private.paced_lesson_access — not staged in QA and not needed by
-- the final form); M4 (20261028213902) restated it around
-- rpc_private.workbook_lesson_published; M5
-- (20261203101851_active_workbook_sections_independent_of_lesson_
-- release.sql) replaced the USING clause outright with the form below,
-- which is the current production definition (verbatim, including its
-- policy comment). Parent-workbook RLS (workbook_assigned_read) remains
-- the enrollment/purchase/admin gate for the workbook itself.
DROP POLICY IF EXISTS workbook_section_assigned_read ON public.digital_workbook_sections;
CREATE POLICY workbook_section_assigned_read ON public.digital_workbook_sections FOR SELECT TO authenticated
 USING(EXISTS(SELECT 1 FROM public.digital_workbooks w WHERE w.id=workbook_id));
COMMENT ON POLICY workbook_section_assigned_read ON public.digital_workbook_sections IS
'Full sections of an authorized active workbook; parent workbook RLS remains authoritative. Linked lesson publication, playback and credit are independent.';

-- workbook_response_owner_read — M1 form (verbatim); never amended.
DROP POLICY IF EXISTS workbook_response_owner_read ON public.digital_workbook_responses;
CREATE POLICY workbook_response_owner_read ON public.digital_workbook_responses FOR SELECT TO authenticated
 USING(user_id=(SELECT auth.uid()));

-- workbook_response_owner_insert / workbook_response_owner_update —
-- FINAL production forms, from M2 (verbatim). M1's forms checked
-- rpc_private.workbook_program_access through a section join; M2 restated
-- both around public.can_edit_digital_workbook, and no later migration
-- amended them. They run against the can_edit_digital_workbook staged in
-- Part C (S1 form — see its lineage note).
DROP POLICY IF EXISTS workbook_response_owner_insert ON public.digital_workbook_responses;
CREATE POLICY workbook_response_owner_insert ON public.digital_workbook_responses FOR INSERT TO authenticated
 WITH CHECK(user_id=(SELECT auth.uid()) AND public.can_edit_digital_workbook((
  SELECT s.workbook_id FROM public.digital_workbook_sections s WHERE s.id=section_id)));
DROP POLICY IF EXISTS workbook_response_owner_update ON public.digital_workbook_responses;
CREATE POLICY workbook_response_owner_update ON public.digital_workbook_responses FOR UPDATE TO authenticated
 USING(user_id=(SELECT auth.uid()))
 WITH CHECK(user_id=(SELECT auth.uid()) AND public.can_edit_digital_workbook((
  SELECT s.workbook_id FROM public.digital_workbook_sections s WHERE s.id=section_id)));

COMMIT;
