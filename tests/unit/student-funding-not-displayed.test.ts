import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { apprenticeDocumentChecklist } from '@/lib/apprenticeship/document-checklist';
import { getNextAction } from '@/lib/domain/credentials';

/**
 * Owner directive, Dec 14, 2026 (clarified the same day): students ARE
 * flagged at intake with the funding they choose — captured staff-side —
 * but funding never appears in the student's dashboard or any
 * student-facing surface as a requirement, checklist, step, status,
 * banner, or display. "Whatever banner shouldn't be in the student's
 * dashboard — make sure you take those out."
 *
 * Companion suite: student-funding-not-required.test.ts (funding never
 * GATES progress). This suite pins the DISPLAY side: no funding wording
 * is rendered to learners, and the apprentice document checklist built
 * for student surfaces never counts funding-family paperwork.
 */

const read = (rel: string) => readFileSync(rel, 'utf8');

describe('apprentice document checklist — funding paperwork never counts on student surfaces', () => {
  const requirements = [
    { document_type: 'government_id', is_required: true },
    { document_type: 'ita_voucher', is_required: true },
    { document_type: 'income_verification', is_required: true },
    { document_type: 'funding_authorization', is_required: true },
  ];

  it('with fundingDocumentsApply: false, funding-family documents are not rows and never missing', () => {
    const result = apprenticeDocumentChecklist(requirements, [], true, {
      programSlug: 'barber-apprenticeship',
      fundingDocumentsApply: false,
    });
    expect(result.rows.map((row) => row.requirement.document_type)).toEqual(['government_id']);
    expect(result.missingCount).toBe(1);
  });

  it('every student-facing checklist call site passes fundingDocumentsApply: false', () => {
    for (const rel of [
      'apps/lms/app/apprentice/documents/page.tsx',
      'apps/lms/app/apprentice/page.tsx',
      'components/apprenticeship/ApprenticeHomePanel.tsx',
    ]) {
      expect(read(rel), rel).toContain('fundingDocumentsApply: false');
      expect(read(rel), rel).not.toContain('fundingDocumentsApply: documentScope.fundingDocumentsApply');
    }
  });
});

describe('credential pipeline — no funding wording reaches the learner', () => {
  it('the payment_pending next action never mentions funding', () => {
    expect(getNextAction('payment_pending').toLowerCase()).not.toContain('funding');
  });

  it('the certification page has no funding status label or coverage message', () => {
    const page = read('apps/lms/app/lms/(app)/certification/page.tsx');
    expect(page).not.toContain('Funding Pending');
    expect(page).not.toContain('Your exam fee is covered');
    expect(page).not.toContain('exam, funding, or credentials');
  });

  it('the exam-fee checkout keeps its protective guard but shows no funding/sponsor wording', () => {
    const page = read('apps/lms/app/lms/(app)/payments/checkout/page.tsx');
    // Guard behavior preserved: a covered learner is never sent to pay.
    expect(page).toContain("funding.fundingStatus === 'approved'");
    expect(page).toContain("funding.fundingStatus === 'pending'");
    // Display removed.
    expect(page).not.toContain('is covering your exam fee');
    expect(page).not.toContain('Your funding request is under review');
    expect(page).not.toContain('SOURCE_LABELS');
  });
});

describe('student surfaces render no funding banner, step, status, or display', () => {
  it('programs page: no funding banner and no funded-programs hero copy', () => {
    const page = read('apps/lms/app/lms/(app)/programs/page.tsx');
    expect(page).not.toContain('FUNDING NOTICE');
    expect(page).not.toContain('Funding available for eligible Indiana residents');
    expect(page).not.toContain('fully funded for eligible');
    expect(page).not.toContain('WIOA funding available');
  });

  it('enrollment tracker: no funding step and no funding field in the status header', () => {
    const page = read('apps/lms/app/enrollment/page.tsx');
    expect(page).not.toContain('Funding Verification');
    expect(page).not.toContain("id: 'funding'");
    expect(page).not.toContain('Funding: {app.funding_source');
    expect(page).not.toContain('We screen for WIOA');
    expect(page).not.toContain('pay $0 in tuition');
  });

  it('application status: no funding pathway badge', () => {
    const page = read('apps/lms/app/lms/(app)/apply/status/page.tsx');
    expect(page).not.toContain('FundingPathwayBadge');
  });

  it('access-pending: no funding approval sentence', () => {
    const page = read('apps/lms/app/lms/access-pending/page.tsx');
    expect(page).not.toContain('approve your funding');
    expect(page.toLowerCase()).not.toContain('state-funded');
  });

  it('orientation: no funding wording at all', () => {
    const page = read('apps/lms/app/lms/(app)/orientation/page.tsx');
    expect(page.toLowerCase()).not.toContain('funding');
  });

  it('dashboard empty state: no funding options copy', () => {
    const page = read('apps/lms/app/lms/(app)/dashboard/page.tsx');
    expect(page).not.toContain('application status, and funding options');
  });

  it('resources: no funding resource cards', () => {
    const page = read('apps/lms/app/lms/(app)/resources/page.tsx');
    expect(page).not.toContain('Funding Options');
    expect(page).not.toContain('Financial Aid FAQ');
    expect(page).not.toContain('Common funding questions');
  });

  it('payments history: a funder name is never rendered as the payment method', () => {
    const page = read('apps/lms/app/lms/(app)/payments/page.tsx');
    expect(page).toContain("row.funding_source === 'self_pay' ? 'self_pay' : null");
    expect(page).not.toContain('method: row.funding_source ?? null');
  });

  it('grant checklist: training steps stay, funding framing is gone', () => {
    const component = read('components/learner/GrantFundedChecklist.tsx');
    expect(component).not.toContain('Required for grant-funded training');
    expect(component).not.toContain('or your funding');
    expect(component).toContain('Orientation and career checklist');
  });

  it('onboarding tour: no funding copy', () => {
    const tour = read('components/onboarding/OnboardingTour.tsx');
    expect(tour).not.toContain('WIOA funding');
    expect(tour).not.toContain('funding programs');
  });
});
