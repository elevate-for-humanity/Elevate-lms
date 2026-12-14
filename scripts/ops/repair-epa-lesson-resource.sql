-- Exact authored-resource correction from the learner/apprentice link audit.
-- The previous EPA URL returned 404 on 2026-12-14. Replacement verified at:
-- https://www.epa.gov/coronavirus-and-disinfectants/six-steps-safe-effective-disinfectant-use
-- Readable lesson content only; no enrollment, answer, grade or hour changes.
begin;

update public.course_lessons
set resources = replace(resources::text,
      'https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively',
      'https://www.epa.gov/coronavirus-and-disinfectants/six-steps-safe-effective-disinfectant-use')::jsonb,
    content_json = replace(content_json::text,
      'https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively',
      'https://www.epa.gov/coronavirus-and-disinfectants/six-steps-safe-effective-disinfectant-use')::jsonb,
    content = replace(content::text,
      'https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively',
      'https://www.epa.gov/coronavirus-and-disinfectants/six-steps-safe-effective-disinfectant-use')::jsonb
where id = '0811f5b7-eeff-428e-bad1-bfa78a791998'
  and course_id = 'a6b0b712-1cf0-475a-ba79-ee2023dea8ec'
  and resources::text like '%https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively%';

do $$
begin
  if not exists (
    select 1 from public.course_lessons
    where id = '0811f5b7-eeff-428e-bad1-bfa78a791998'
      and resources @> '[{"url":"https://www.epa.gov/coronavirus-and-disinfectants/six-steps-safe-effective-disinfectant-use"}]'::jsonb
      and content_json::text not like '%https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively%'
      and content::text not like '%https://www.epa.gov/coronavirus/using-disinfectant-products-safely-and-effectively%'
  ) then
    raise exception 'EPA_LESSON_RESOURCE_REPAIR_NOT_VERIFIED';
  end if;
end $$;

commit;
