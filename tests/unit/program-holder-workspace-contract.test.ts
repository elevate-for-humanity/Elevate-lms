import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workspace = readFileSync('lib/program-holder/workspace.ts', 'utf8');
const navigation = readFileSync('lib/navigation/navigation-config.ts', 'utf8');

describe('Program Holder workspace contract', () => {
  it('uses canonical program enrollments for the enrolled roster', () => {
    expect(workspace).toContain("from('program_enrollments')");
    expect(workspace).toContain(".in('program_holder_id', rosterHolderIds)");
    // The roster deliberately carries NO SQL status allowlist (Dec 7,
    // 2026 sweep fix): admin's roster for a holder includes every
    // enrollment state, and the old allowlist silently hid suspended /
    // withdrawn / payment-required learners from the portal. Eligibility
    // is enforced by canonical learner identity instead.
    expect(workspace).toContain('No status allowlist');
    expect(workspace).toContain('isEligibleRosterRow');
    expect(workspace).toContain('learnerProfileId');
  });

  it('keeps applicants separate from enrolled students', () => {
    expect(workspace).toContain("from('program_holder_students')");
    expect(workspace).toContain("in('status', ['applicant', 'applied', 'pending'])");
  });

  it.each(['students', 'programs', 'hours', 'compliance', 'documents', 'reports', 'settings'])(
    'exposes the %s workspace route',
    (route) => expect(navigation).toContain(`/program-holder/${route}`),
  );
});
