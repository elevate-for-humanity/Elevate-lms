/** Canonical learner-submission states waiting for instructor action. */
export const SUBMISSION_REVIEW_STATUSES = ['submitted', 'under_review'] as const;
export const SUBMISSION_REVIEW_URL = '/instructor/submissions?status=awaiting_review';
export function isSubmissionAwaitingReview(submission: { status?: string | null }) {
  return (SUBMISSION_REVIEW_STATUSES as readonly string[]).includes(submission.status ?? '');
}
