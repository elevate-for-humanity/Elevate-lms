import { isLearnerRosterProfile } from '@/lib/program-holder/roster-eligibility';

export { WORKFORCE_PORTAL_ACCESS_ROLES as WORKFORCE_ACCESS_ROLES } from '@/lib/rbac/role-matrix';

export function isPlatformOversight(roles: readonly string[]) {
  return roles.some((role) => role === 'admin' || role === 'super_admin');
}

export function learnerId(row: { user_id?: string | null; student_id?: string | null }) {
  return row.user_id || row.student_id || null;
}

export function filterEnrollments<T extends { enrollment_state?: string; at_risk?: boolean }>(
  rows: T[],
  filter?: string,
) {
  if (filter === 'at-risk') return rows.filter((row) => row.at_risk === true);
  if (filter === 'active')
    return rows.filter((row) => ['active', 'enrolled'].includes(row.enrollment_state ?? ''));
  if (filter === 'completed') return rows.filter((row) => row.enrollment_state === filter);
  return rows;
}

export function enrollmentSummary(
  rows: Array<{
    user_id?: string | null;
    student_id?: string | null;
    enrollment_state?: string;
    at_risk?: boolean;
  }>,
) {
  return {
    participants: new Set(rows.map(learnerId).filter(Boolean)).size,
    enrollments: rows.length,
    active: filterEnrollments(rows, 'active').length,
    activeParticipants: new Set(filterEnrollments(rows, 'active').map(learnerId).filter(Boolean))
      .size,
    completed: filterEnrollments(rows, 'completed').length,
    atRisk: filterEnrollments(rows, 'at-risk').length,
  };
}

export function enrollmentNeedsReview(row: {
  source?: string | null;
  profile?: { id?: unknown; role?: unknown; email?: unknown; full_name?: unknown };
}) {
  const name = String(row.profile?.full_name ?? '')
    .trim()
    .toLowerCase();
  const email = String(row.profile?.email ?? '').trim().toLowerCase();
  return (
    ['qa_e2e', 'test', 'demo', 'seed_test'].includes(String(row.source ?? '').toLowerCase()) ||
    name.startsWith('[qa') ||
    name === 'test barber student' ||
    // Dec 7, 2026: two leak shapes the shared roster rule does not catch —
    // a profile with NO recorded name (rendered "Name not recorded" as
    // participant row 1 in the sweep) and test mailboxes on the bare
    // test.com domain (own-engine-test-2024@test.com), which is not in
    // TEST_EMAIL_DOMAINS and does not end in .test.
    name === '' ||
    email.endsWith('@test.com') ||
    !row.profile ||
    !isLearnerRosterProfile(row.profile)
  );
}

// Quote all cells and neutralize spreadsheet formulas in user-entered fields.
export function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
