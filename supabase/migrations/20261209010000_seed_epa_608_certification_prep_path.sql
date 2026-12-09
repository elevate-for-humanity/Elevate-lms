-- Seed the first named learning plan: "EPA 608 Certification Prep".
--
-- A learning path is a named bundle of courses presented as one path with a
-- single progress percentage, derived at read time from lesson_progress
-- (lib/lms/learning-path-progress.ts). The programs entry pins the exact
-- EPA 608 course alongside its HVAC program so progress resolution never
-- depends on program-to-course expansion alone. Idempotent: re-running
-- this migration never duplicates the path.
insert into public.learning_paths (
  name,
  description,
  path_type,
  programs,
  estimated_weeks,
  difficulty,
  is_featured,
  is_active,
  skills
)
select
  'EPA 608 Certification Prep',
  'The complete EPA Section 608 preparation path: the HVAC and EPA 608 course with its practice exams, ending ready for the proctored EPA 608 certification exam.',
  'credential',
  jsonb_build_array(
    jsonb_build_object(
      'name', 'EPA 608 Technician Certification',
      'order', 1,
      'program_id', '4226f7f6-fbc1-44b5-83e8-b12ea149e4c7',
      'course_id', 'd48c61c4-8880-4d9d-9ab5-fab4dd51b201',
      'duration_weeks', 6
    )
  ),
  6,
  'beginner',
  true,
  true,
  jsonb_build_array('EPA 608', 'HVAC', 'Refrigeration')
where not exists (
  select 1 from public.learning_paths where name = 'EPA 608 Certification Prep'
);
