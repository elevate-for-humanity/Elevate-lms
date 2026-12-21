import { reviewedCertiportCourseCodes } from '../partners/certiport-exam-policy';
import type { SupabaseClient } from '@supabase/supabase-js';
import { validateCertiportSelection, validateCredentialSelection, validateExamEnrollment, type ExamEnrollment } from './enrollment-exam-validation';

type EligibilityFailure = { ok: false; reason: string; status: number };

/** Read-only. An unavailable or ambiguous catalogue never grants eligibility. */
export async function loadCertiportExamEligibility(
  db: SupabaseClient, studentId: string, enrollmentId: string, examCode: string,
): Promise<EligibilityFailure | { ok: true; enrollment: ExamEnrollment }> {
  const { data: enrollment, error } = await db.from('program_enrollments')
    .select('id,user_id,student_id,program_id,program_slug,course_id,status,funding_source')
    .eq('id', enrollmentId).maybeSingle();
  if (error) return { ok: false as const, reason: 'enrollment_lookup_unavailable', status: 503 };
  const identity = validateExamEnrollment(enrollment as ExamEnrollment | null, studentId, enrollmentId);
  if (identity.ok === false) return { ...identity, status: 422 };

  const { data: course, error: courseError } = await db.from('courses')
    .select('id,program_id,status,metadata').eq('id', enrollment!.course_id).maybeSingle();
  if (courseError) return { ok: false, reason: 'course_catalogue_unavailable', status: 503 };
  if (!course || course.id !== enrollment!.course_id || course.program_id !== enrollment!.program_id
    || course.status !== 'published' || course.metadata?.ownerWithdrawal) {
    return { ok: false, reason: 'course_binding_unverified', status: 422 };
  }

  // lms_lessons is the existing published catalogue view. No title guessing,
  // replacement-course expansion, progress changes, or schema fallback.
  const { data: lessons, error: lessonError } = await db.from('lms_lessons')
    .select('partner_exam_code').eq('course_id', enrollment!.course_id)
    .eq('is_published', true).not('partner_exam_code', 'is', null);
  if (lessonError || !Array.isArray(lessons)) {
    return { ok: false as const, reason: 'course_exam_lookup_unavailable', status: 503 };
  }
  const codes = lessons.map(row => row.partner_exam_code).filter((code): code is string => typeof code === 'string');
  if (codes.length === 0) codes.push(...reviewedCertiportCourseCodes(course, enrollment!.program_id!));
  const decision = validateCertiportSelection(enrollment, studentId, enrollmentId, examCode, codes);
  if (decision.ok === false) return { ...decision, status: 422 };
  return { ok: true as const, enrollment: enrollment as ExamEnrollment };
}

/** All providers use exact registry IDs; names and abbreviations are never authority. */
export async function loadCredentialExamEligibility(db: SupabaseClient, authorization: {
  user_id: string; enrollment_id: string | null; program_id: string | null; credential_id: string | null;
}): Promise<EligibilityFailure | { ok: true }> {
  if (!authorization.enrollment_id || !authorization.program_id || !authorization.credential_id) {
    return { ok: false as const, reason: 'authorization_binding_missing', status: 422 };
  }
  const { data: enrollment, error } = await db.from('program_enrollments')
    .select('id,user_id,student_id,program_id,program_slug,course_id,status')
    .eq('id', authorization.enrollment_id).maybeSingle();
  if (error) return { ok: false as const, reason: 'enrollment_lookup_unavailable', status: 503 };
  const identity = validateExamEnrollment(enrollment, authorization.user_id, authorization.enrollment_id);
  if (identity.ok === false) return { ...identity, status: 422 };
  const [program, course] = await Promise.all([
    db.from('program_credentials').select('credential_id').eq('program_id', authorization.program_id),
    db.from('training_courses').select('credential_id').eq('program_id', authorization.program_id)
      .or(`id.eq.${enrollment!.course_id},canonical_course_id.eq.${enrollment!.course_id}`),
  ]);
  if (program.error || course.error || !Array.isArray(program.data) || !Array.isArray(course.data)) {
    return { ok: false as const, reason: 'credential_lookup_unavailable', status: 503 };
  }
  const decision = validateCredentialSelection({
    enrollment, studentId: authorization.user_id, enrollmentId: authorization.enrollment_id,
    programId: authorization.program_id, credentialId: authorization.credential_id,
    programCredentialIds: program.data.map(row => row.credential_id),
    courseCredentialIds: course.data.map(row => row.credential_id).filter(Boolean),
  });
  if (decision.ok === false) return { ...decision, status: 422 };
  return { ok: true };
}
