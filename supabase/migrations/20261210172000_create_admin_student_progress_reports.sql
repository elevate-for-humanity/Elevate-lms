-- Administrative report snapshots are separate from enrollment and instructor attestations.
CREATE TABLE public.admin_student_progress_reports (
  id uuid PRIMARY KEY,
  enrollment_id uuid REFERENCES public.program_enrollments(id) ON DELETE SET NULL,
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  prepared_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  prepared_by_name text NOT NULL CHECK (length(prepared_by_name) BETWEEN 1 AND 200),
  student_name text NOT NULL,
  program_name text NOT NULL,
  program_reference text,
  enrollment_date date,
  report_date date NOT NULL,
  progress_percent numeric(5,2) NOT NULL CHECK (progress_percent BETWEEN 0 AND 100),
  completion_status text NOT NULL CHECK (completion_status IN ('on_track', 'needs_support', 'completed')),
  expected_completion_date date,
  program_progress text NOT NULL CHECK (length(program_progress) BETWEEN 1 AND 5000),
  remaining_work text CHECK (length(remaining_work) <= 1500),
  assessment_progress text CHECK (length(assessment_progress) <= 1500),
  final_grade text CHECK (length(final_grade) <= 200),
  instructor_comments text CHECK (length(instructor_comments) <= 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_student_progress_reports_completion_check
    CHECK (completion_status <> 'completed' OR (progress_percent = 100 AND remaining_work IS NULL))
);

CREATE INDEX admin_student_progress_reports_student_date_idx
  ON public.admin_student_progress_reports (student_id, report_date DESC, created_at DESC);

ALTER TABLE public.admin_student_progress_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.admin_student_progress_reports FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.admin_student_progress_reports TO service_role;
