const GRANT_SOURCES = new Set(['wioa', 'wioa_ita', 'wrg', 'workforce_ready_grant']);
const CONFIRMED = new Set([
  'active', 'enrolled', 'in_progress', 'confirmed', 'onboarding', 'orientation', 'completed', 'graduated',
]);

type GrantEvidence = {
  funding_source: string | null;
  funding_status: string | null;
  funding_verified: boolean | null;
  status: string | null;
  enrollment_state: string | null;
  revoked_at?: string | null;
  suspended_at?: string | null;
  cancelled_at?: string | null;
  refunded_at?: string | null;
};

function normalized(value: string | null | undefined) {
  return (value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/** Only an explicit, verified and funded grant on a confirmed enrollment qualifies. */
export function isConfirmedGrantEnrollment(row: GrantEvidence) {
  if (row.revoked_at || row.suspended_at || row.cancelled_at || row.refunded_at) return false;
  const state = normalized(row.enrollment_state);
  return (
    row.funding_verified === true &&
    normalized(row.funding_status) === 'funded' &&
    GRANT_SOURCES.has(normalized(row.funding_source)) &&
    CONFIRMED.has(normalized(row.status)) &&
    (!state || CONFIRMED.has(state))
  );
}

export function countCompletedGrantModules(
  expectedIds: readonly string[],
  rows: readonly { scorm_package_id: string; status: string | null }[],
) {
  const expected = new Set(expectedIds);
  return new Set(
    rows.filter((row) => expected.has(row.scorm_package_id) &&
      ['completed', 'passed'].includes(normalized(row.status)))
      .map((row) => row.scorm_package_id),
  ).size;
}

export function grantExamUploadStatus(
  programId: string | null,
  uploads: readonly {
    program_id: string | null;
    upload_type: string | null;
    verification_status: string | null;
  }[],
) {
  const statuses = programId ? uploads
    .filter((upload) => upload.program_id === programId && upload.upload_type === 'exam_result')
    .map((upload) => upload.verification_status) : [];
  if (statuses.includes('approved')) return 'approved';
  if (statuses.includes('pending')) return 'pending';
  if (statuses.includes('rejected')) return 'rejected';
  return 'not_submitted';
}
