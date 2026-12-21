import { isEnrolledCertiportExam } from '../partners/certiport-exam-policy';

export type ExamEnrollment = {
  id: string;
  user_id: string | null;
  student_id?: string | null;
  program_id: string | null;
  program_slug: string | null;
  course_id: string | null;
  status: string | null;
  funding_source?: string | null;
};

export type ExamDecision = { ok: true } | { ok: false; reason: string };
const eligibleStatuses = new Set(['active', 'enrolled', 'in_progress', 'confirmed', 'completed']);

/** Inputs must be loaded by the server; never pass request-supplied enrollment objects. */
export function validateExamEnrollment(
  enrollment: ExamEnrollment | null,
  studentId: string,
  enrollmentId: string,
): ExamDecision {
  if (!enrollment || enrollment.id !== enrollmentId) return { ok: false, reason: 'enrollment_not_found' };
  // Conflicting identity columns are ambiguous; either sole identity may be used.
  const owners = [enrollment.user_id, enrollment.student_id].filter(Boolean);
  if (!owners.length || owners.some(owner => owner !== studentId)) return { ok: false, reason: 'enrollment_owner_mismatch' };
  if (!eligibleStatuses.has(enrollment.status ?? '')) return { ok: false, reason: 'enrollment_not_eligible' };
  if (!enrollment.program_id || !enrollment.course_id) return { ok: false, reason: 'enrollment_binding_missing' };
  return { ok: true };
}

export function validateCertiportSelection(
  enrollment: ExamEnrollment | null,
  studentId: string,
  enrollmentId: string,
  examCode: string,
  courseExamCodes: readonly string[],
): ExamDecision {
  const decision = validateExamEnrollment(enrollment, studentId, enrollmentId);
  if (decision.ok === false) return decision;
  if (!isEnrolledCertiportExam(enrollment!.program_slug ?? '', courseExamCodes, examCode)) {
    return { ok: false, reason: 'exam_course_mismatch' };
  }
  return { ok: true };
}

/** Provider-independent credential check for the authorization/scheduling lane. */
export function validateCredentialSelection(input: {
  enrollment: ExamEnrollment | null; studentId: string; enrollmentId: string;
  programId: string; credentialId: string;
  programCredentialIds: readonly string[]; courseCredentialIds: readonly string[];
}): ExamDecision {
  const decision = validateExamEnrollment(input.enrollment, input.studentId, input.enrollmentId);
  if (decision.ok === false) return decision;
  if (input.enrollment!.program_id !== input.programId
    || !input.credentialId
    || !input.programCredentialIds.includes(input.credentialId)
    || !input.courseCredentialIds.includes(input.credentialId)) {
    return { ok: false, reason: 'credential_course_mismatch' };
  }
  return { ok: true };
}
