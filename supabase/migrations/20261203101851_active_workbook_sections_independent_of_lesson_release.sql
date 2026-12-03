-- Owner-authorized complete workbook study access. Workbook publication is
-- digital_workbooks.is_active; a linked video's release is a separate decision.
-- Parent workbook RLS still requires enrollment, a paid purchase, licensed
-- teaching assignment or an MFA-protected administrator. No lesson, time,
-- completion, signature, enrollment, billing or saved-answer rows are changed.
ALTER POLICY workbook_section_assigned_read ON public.digital_workbook_sections
USING (
 EXISTS (
  SELECT 1 FROM public.digital_workbooks w
  WHERE w.id=digital_workbook_sections.workbook_id
 )
);
COMMENT ON POLICY workbook_section_assigned_read ON public.digital_workbook_sections IS
'Full sections of an authorized active workbook; parent workbook RLS remains authoritative. Linked lesson publication, playback and credit are independent.';
