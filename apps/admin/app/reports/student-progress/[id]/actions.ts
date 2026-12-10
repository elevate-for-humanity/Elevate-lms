'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getAuthorizedAdminDataClient } from '@/lib/admin/authorized-data-client';
import { requireRole } from '@/lib/auth/require-role';

const date = z.string().date();
const reportForm = z
  .object({
    request_id: z.string().uuid(),
    enrollment_id: z.string().uuid(),
    report_date: date,
    expected_completion_date: z.union([date, z.literal('')]),
    progress_percent: z
      .string()
      .regex(/^\d{1,3}(\.\d{1,2})?$/)
      .transform(Number)
      .pipe(z.number().min(0).max(100)),
    completion_status: z.enum(['on_track', 'needs_support', 'completed']),
    program_progress: z.string().trim().min(1).max(5000),
    remaining_work: z.string().trim().max(1500),
    assessment_progress: z.string().trim().max(1500),
    final_grade: z.string().trim().max(200),
    instructor_comments: z.string().trim().max(5000),
  })
  .refine(
    (report) =>
      report.completion_status !== 'completed' ||
      (report.progress_percent === 100 && !report.remaining_work),
    {
      message:
        'A completed report requires 100% progress and no remaining work.',
    },
  );

export async function saveStudentProgressReport(form: FormData) {
  const auth = await requireRole(['admin', 'super_admin']);
  const input = reportForm.safeParse(Object.fromEntries(form));
  const studentId = z.string().uuid().parse(form.get('student_id'));
  const path = '/reports/student-progress/' + studentId;
  if (!input.success) redirect(path + '?error=invalid');

  const db = await getAuthorizedAdminDataClient(auth);
  const [
    { data: enrollment, error: enrollmentError },
    { data: student, error: studentError },
  ] = await Promise.all([
    db
      .from('program_enrollments')
      .select('id,program_id,program_slug,enrolled_at,user_id,student_id')
      .eq('id', input.data.enrollment_id)
      .maybeSingle(),
    db
      .from('profiles')
      .select('full_name,first_name,last_name')
      .eq('id', studentId)
      .maybeSingle(),
  ]);
  if (enrollmentError || studentError) redirect(path + '?error=unavailable');
  if (
    !student ||
    !enrollment ||
    (enrollment.user_id ?? enrollment.student_id) !== studentId
  ) {
    redirect(path + '?error=invalid');
  }

  const { data: program, error: programError } = enrollment.program_id
    ? await db
        .from('programs')
        .select('title,intraining_program_id')
        .eq('id', enrollment.program_id)
        .maybeSingle()
    : { data: null, error: null };
  if (programError) redirect(path + '?error=unavailable');
  const studentName =
    student.full_name ||
    [student.first_name, student.last_name].filter(Boolean).join(' ');
  const programName = program?.title || enrollment.program_slug;
  const preparer =
    auth.profile.full_name ||
    [auth.profile.first_name, auth.profile.last_name].filter(Boolean).join(' ');
  if (!studentName || !programName || !preparer)
    redirect(path + '?error=identity');

  const { request_id, ...fields } = input.data;
  const { error } = await db.from('admin_student_progress_reports').insert({
    ...fields,
    student_id: studentId,
    id: request_id,
    student_name: studentName,
    program_name: programName,
    program_reference: program?.intraining_program_id
      ? String(program.intraining_program_id)
      : null,
    enrollment_date: enrollment.enrolled_at
      ? new Intl.DateTimeFormat('en-CA', {
          timeZone: 'America/New_York',
        }).format(new Date(enrollment.enrolled_at))
      : null,
    expected_completion_date: fields.expected_completion_date || null,
    remaining_work: fields.remaining_work || null,
    assessment_progress: fields.assessment_progress || null,
    final_grade: fields.final_grade || null,
    instructor_comments: fields.instructor_comments || null,
    prepared_by: auth.user.id,
    prepared_by_name: preparer,
  });
  if (error) {
    if (error.code !== '23505') redirect(path + '?error=unavailable');
    const { data: existing, error: lookupError } = await db
      .from('admin_student_progress_reports')
      .select('id')
      .eq('id', request_id)
      .eq('enrollment_id', fields.enrollment_id)
      .eq('prepared_by', auth.user.id)
      .maybeSingle();
    if (lookupError || !existing) redirect(path + '?error=unavailable');
  }
  redirect(path + '?report=' + request_id);
}
