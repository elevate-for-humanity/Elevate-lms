import { isStaffVerifiedExamEvidence, type ReviewedCredentialUpload } from '@/lib/credentials/upload-verification';
import { learnerProfileId } from './enrollment-identity';
import { evidenceEnrollment } from './testing-report';
import { isApprovedDocument } from './document-review';

/** Explicit disclosure contract. New database fields are private by default. */
const TRAINING_FIELDS = [
  'id', 'user_id', 'full_name', 'email', 'phone', 'applicant_name', 'applicant_email',
  'applicant_phone', 'status', 'application_status', 'enrollment_state', 'program_id',
  'program_slug', 'enrolled_at', 'progress_percent', 'at_risk', 'next_required_action',
  'training_start_date', 'training_end_date', 'expected_end_date', 'student_start_date',
  'start_date', 'completion_date', 'completed_at', 'total_hours_completed', 'lms_completed',
  'practical_skills_verified', 'roster_source', 'enrollment_id', 'work_start_date',
  'work_progress', 'hours_taught', 'hours_required', 'work_site', 'updated_at',
  'certification_status', 'credential_earned_date', 'certificate_verified_at', 'training_evidence_status',
  'submitted_hours',
] as const;

export function holderTrainingRecord(row: Record<string, unknown>): Record<string, any> {
  return Object.fromEntries(TRAINING_FIELDS.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]));
}

/**
 * Enrollment states that are NOT in training yet (applicant awaiting
 * approval, checkout/payment pending) or no longer in training
 * (withdrawn/inactive). A completion-date alert on such a row is noise:
 * the student has not started (or has left), so there is no completion
 * date to miss — and the alert string masks the row's real
 * next_required_action in the holder's Students table. Cleared at
 * source 2026-12-23 (Elizabeth's order): completion alerts fire only
 * for students actually in training.
 */
const NOT_IN_TRAINING_STATES = new Set([
  'unassigned', 'applied', 'checkout_pending', 'payment_required',
  'pending_payment', 'pending_admin_review', 'withdrawn', 'inactive',
]);

export function completionAlert(row: Record<string, any>, today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date())): string | null {
  if (row.completion_date || row.completed_at) return null;
  if (['completed', 'graduated'].includes(String(row.status || row.enrollment_state).toLowerCase()))
    return 'Actual completion date needs documentation';
  if (NOT_IN_TRAINING_STATES.has(String(row.status || '').toLowerCase()) ||
      NOT_IN_TRAINING_STATES.has(String(row.enrollment_state || '').toLowerCase()))
    return null;
  const expected = row.expected_end_date || row.training_end_date;
  if (!expected) return 'Expected completion date missing';
  const days = Math.round((Date.parse(String(expected).slice(0, 10) + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
  if (!Number.isFinite(days)) return 'Expected completion date needs review';
  if (days < 0) return 'Completion overdue — confirm progress';
  if (days === 0) return 'Completion due today';
  if (days <= 7) return 'Completion due within 7 days';
  if (days <= 14) return 'Completion due within 14 days';
  if (days <= 30) return 'Completion due within 30 days';
  return null;
}

/** A submitted file is evidence awaiting review, never automatic certification. */
export function holderCredentialStatus(
  row: Record<string, any>,
  uploads: Array<ReviewedCredentialUpload & { user_id?: string; program_id?: string; verified_at?: string | null }>,
) {
  const learnerId = learnerProfileId(row);
  const matching = uploads.filter(c => learnerId && row.program_id &&
    c.user_id === learnerId && c.program_id === row.program_id);
  const approved = matching.filter(isStaffVerifiedExamEvidence).sort((a, b) => String(b.verified_at || '').localeCompare(String(a.verified_at || '')))[0];
  return {
    certification_status: approved ? 'Approved evidence'
      : matching.some(c => c.verification_status === 'pending') ? 'Submitted for review'
      : matching.some(c => ['approved', 'verified'].includes(c.verification_status)) ? 'Upload received'
      : matching.some(c => c.verification_status === 'rejected') ? 'Rejected — resubmit'
      : 'Upload missing',
    credential_earned_date: approved?.credential_earned_date || null,
    certificate_verified_at: approved?.verified_at || null,
  };
}

const TRAINING_EVIDENCE_TYPES = new Set(['testing_evidence', 'lab_tracker', 'student_completion', 'assessment_results']);

export function holderTrainingEvidenceStatus(row: Record<string, any>, documents: Record<string, any>[]) {
  const enrollmentId = row.roster_source === 'holder_student' ? row.enrollment_id : row.id;
  const matching = enrollmentId ? documents.filter(document =>
    TRAINING_EVIDENCE_TYPES.has(document.document_type) &&
    evidenceEnrollment(document.description) === enrollmentId) : [];
  if (matching.some(isApprovedDocument)) return 'Approved evidence';
  if (matching.some(document => String(document.status).toLowerCase() !== 'rejected')) return 'Submitted for review';
  if (matching.length) return 'Rejected — resubmit';
  return null;
}
