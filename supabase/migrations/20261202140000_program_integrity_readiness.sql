CREATE OR REPLACE VIEW public.program_integrity AS
WITH curriculum_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.curriculum_lessons
  WHERE status = 'published'
  GROUP BY program_id
), course_counts AS (
  SELECT c.program_id,
    count(*) AS courses,
    coalesce(sum(l.total), 0)::bigint AS lessons,
    coalesce(sum(m.total), 0)::bigint AS modules
  FROM public.courses c
  LEFT JOIN (
    SELECT course_id, count(*) AS total
    FROM public.course_lessons
    WHERE is_published IS TRUE
    GROUP BY course_id
  ) l ON l.course_id = c.id
  LEFT JOIN (
    SELECT course_id, count(*) AS total
    FROM public.course_modules
    GROUP BY course_id
  ) m ON m.course_id = c.id
  GROUP BY c.program_id
), legacy_module_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.modules
  GROUP BY program_id
), enrollment_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.program_enrollments
  WHERE status = 'active'
  GROUP BY program_id
), certificate_counts AS (
  SELECT program_id, count(*) AS total
  FROM public.program_completion_certificates
  GROUP BY program_id
), program_rules AS (
  SELECT DISTINCT entity_id AS program_id
  FROM public.completion_rules
  WHERE entity_type = 'program' AND is_active IS TRUE AND is_required IS TRUE
), job_ready_packages AS (
  -- These launch routes come from the Job Ready Indy learner catalog.
  SELECT * FROM (VALUES
    ('jri-badge-1-mindsets', 'mindsets'),
    ('jri-badge-2-self-management', 'self-management'),
    ('jri-badge-3-learning-strategies', 'learning-strategies'),
    ('jri-badge-4-social-skills', 'social-skills'),
    ('jri-badge-5-workplace-skills', 'workplace-skills'),
    ('jri-badge-6-launch-a-career', 'launch-a-career')
  ) AS mapping(program_slug, module_slug)
), evidence AS (
  SELECT p.id, p.slug, p.title, p.status, p.category, p.published, p.is_active, p.description,
    coalesce(curriculum.total, c.lessons, 0) AS total_lessons,
    coalesce(nullif(c.modules, 0), legacy.total, 0) AS total_modules,
    coalesce(e.total, 0) AS active_enrollments,
    coalesce(cert.total, 0) AS certificates_issued,
    coalesce(c.courses > 0, false) AS has_course_row,
    (rules.program_id IS NOT NULL) AS has_completion_rule,
    (p.delivery_model = 'scorm_external' AND jri.program_slug IS NOT NULL) IS TRUE AS uses_job_ready,
    EXISTS (
      SELECT 1 FROM public.scorm_packages pkg
      WHERE pkg.launch_url = '/lms/career/job-ready/' || jri.module_slug
        AND pkg.package_url = '/scorm/job-ready/' || jri.module_slug || '/package.zip'
        AND pkg.metadata @> '{"catalog":"job-ready-indy","learner_module":true}'::jsonb
        AND pkg.active IS TRUE AND pkg.status = 'published'
    ) AS has_job_ready_package
  FROM public.programs p
  LEFT JOIN curriculum_counts curriculum ON curriculum.program_id = p.id
  LEFT JOIN course_counts c ON c.program_id = p.id
  LEFT JOIN legacy_module_counts legacy ON legacy.program_id = p.id
  LEFT JOIN enrollment_counts e ON e.program_id = p.id
  LEFT JOIN certificate_counts cert ON cert.program_id = p.id
  LEFT JOIN program_rules rules ON rules.program_id = p.id
  LEFT JOIN job_ready_packages jri ON jri.program_slug = p.slug
  WHERE p.status IS DISTINCT FROM 'archived'
    AND p.archived_at IS NULL
    AND coalesce(p.title, '') NOT ILIKE '[QA%'
    AND coalesce(p.slug, '') NOT ILIKE 'qa-%'
), checks AS (
  SELECT evidence.*,
    array_remove(ARRAY[
      CASE WHEN NOT uses_job_ready AND total_lessons = 0 THEN 'no_lessons' END,
      CASE WHEN NOT uses_job_ready AND total_modules = 0 THEN 'no_modules' END,
      CASE WHEN NOT uses_job_ready AND NOT has_course_row THEN 'no_course_row' END,
      CASE WHEN NOT uses_job_ready AND NOT has_completion_rule THEN 'no_completion_rule' END,
      CASE WHEN uses_job_ready AND NOT has_job_ready_package THEN 'no_scorm_package' END,
      CASE WHEN nullif(btrim(title), '') IS NULL THEN 'no_title' END,
      CASE WHEN slug IS NULL OR slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN 'bad_slug' END,
      CASE WHEN nullif(btrim(category), '') IS NULL THEN 'no_category' END,
      CASE WHEN published IS NOT TRUE THEN 'not_published' END,
      CASE WHEN nullif(btrim(description), '') IS NULL THEN 'no_description' END
    ], NULL) AS failing_checks
  FROM evidence
)
SELECT id, slug, title, status, category, published, is_active,
  total_lessons, total_modules, active_enrollments, certificates_issued,
  has_course_row, has_completion_rule,
  round(100.0 * (1 - cardinality(failing_checks)::numeric /
    CASE WHEN uses_job_ready THEN 6 ELSE 9 END))::integer AS integrity_score,
  failing_checks
FROM checks;

COMMENT ON VIEW public.program_integrity IS
  'Scores applicable program readiness checks. Enrollment volume is informational. Job Ready Indy badges use the published SCORM catalog.';
