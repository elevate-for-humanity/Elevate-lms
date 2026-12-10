-- Expand only the existing JSON allowlist. Existing rows and policies are unchanged.
alter table public.digital_workbook_responses
  drop constraint digital_workbook_responses_answers_check,
  add constraint digital_workbook_responses_answers_check check (
    jsonb_typeof(answers) = 'object'
    and octet_length(answers::text) <= 60000
    and (answers - array['notes', 'practice1', 'practice2', 'practice3', 'nextGoal', 'selfCheck']) = '{}'::jsonb
    and jsonb_path_query_array(answers, '$.*?(@.type() != "string")') = '[]'::jsonb
    and (not (answers ? 'selfCheck') or char_length(answers->>'selfCheck') between 1 and 1000)
  ) not valid;

alter table public.digital_workbook_responses
  validate constraint digital_workbook_responses_answers_check;
