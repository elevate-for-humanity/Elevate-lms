import { describe, expect, it } from 'vitest';
import {
  apprenticeDocumentChecklist,
  isConditionalDocumentType,
  isFundingFamilyDocumentType,
  scopeApprenticeUploadTypes,
} from '@/lib/apprenticeship/document-checklist';
import {
  isWorkforceAgencyFunding,
  resolveLearnerDocumentScope,
} from '@/lib/billing/learner-billing-requirement';

// Dashboard scoping fix (2026-12-02): a learner's document checklist may
// only contain items that belong to their program and funding path.
// Rebecca Sebree (barber, paid in full) was demanded ITIN/funding
// paperwork; these tests pin the scoping rules that prevent that.
const barberRequirements = [
  { document_type: 'government_id', is_required: true },
  { document_type: 'social_security_card', is_required: true },
  { document_type: 'itin_documentation', is_required: true },
  { document_type: 'transfer_hours_documentation', is_required: true },
  { document_type: 'income_verification', is_required: true },
  { document_type: 'ita_voucher', is_required: true },
];
const uploadedCore = [
  { document_type: 'government_id', status: 'verified' },
  { document_type: 'social_security_card', status: 'verified' },
];

describe('conditional document types', () => {
  it('recognizes the conditional set', () => {
    expect(isConditionalDocumentType('itin_documentation')).toBe(true);
    expect(isConditionalDocumentType('transfer_hours_documentation')).toBe(true);
    expect(isConditionalDocumentType('government_id')).toBe(false);
  });

  it('never counts conditional items toward missing, even when required and absent', () => {
    const result = apprenticeDocumentChecklist(barberRequirements, uploadedCore, true, {
      fundingDocumentsApply: false,
    });
    expect(result.missingCount).toBe(0);
    expect(result.rows.map((row) => row.requirement.document_type)).toEqual([
      'government_id', 'social_security_card',
    ]);
    expect(result.submittedOptionalRows).toEqual([]);
  });

  it('omits absent ITIN and transfer tasks while preserving real missing requirements', () => {
    const result = apprenticeDocumentChecklist([
      ...barberRequirements,
      { document_type: 'proof_of_address', is_required: true },
    ], uploadedCore, false, { fundingDocumentsApply: false });
    const byType = new Map(result.rows.map((row) => [row.requirement.document_type, row]));
    for (const type of ['itin_documentation', 'transfer_hours_documentation']) {
      expect(byType.has(type)).toBe(false);
    }
    expect(byType.get('proof_of_address')).toMatchObject({ status: 'missing', required: true });
    expect(result.missingCount).toBe(2); // Residence evidence and the learner's own signature.
  });

  it('preserves review status and accepted evidence for optional uploads', () => {
    for (const [verification_status, status] of [['pending', 'pending'], ['rejected', 'rejected'], ['approved', 'complete']]) {
      const result = apprenticeDocumentChecklist(
        [{ document_type: 'itin_documentation', is_required: false }],
        [{ document_type: 'itin_documentation', verification_status }],
        true,
      );
      expect(result.rows).toEqual([]);
      expect(result.submittedOptionalRows[0]).toMatchObject({ status, required: false });
      expect(result.missingCount).toBe(0);
    }
  });

  it.each(['itin_documentation', 'transfer_hours_documentation'])(
    'preserves submitted %s evidence when legacy configuration incorrectly says required',
    (document_type) => {
      const document = { document_type, verification_status: 'approved' };
      const result = apprenticeDocumentChecklist(
        [{ document_type, is_required: true }],
        [document],
        true,
      );
      expect(result.rows).toEqual([]);
      expect(result.submittedOptionalRows).toHaveLength(1);
      expect(result.submittedOptionalRows[0]).toMatchObject({ status: 'complete', required: false });
      expect(result.submittedOptionalRows[0].document).toBe(document);
      expect(result.missingCount).toBe(0);
      expect(document).toEqual({ document_type, verification_status: 'approved' });
    },
  );
});

describe('funding-family scoping', () => {
  it('recognizes the shared funding-family set', () => {
    for (const type of [
      'funding',
      'wioa_funding',
      'ita_funding',
      'ita_voucher',
      'voucher',
      'funding_authorization',
      'income_verification',
      'eligibility',
    ]) {
      expect(isFundingFamilyDocumentType(type)).toBe(true);
    }
    expect(isFundingFamilyDocumentType('government_id')).toBe(false);
  });

  it('drops funding-family rows entirely when agency funding does not apply', () => {
    const result = apprenticeDocumentChecklist(barberRequirements, uploadedCore, true, {
      fundingDocumentsApply: false,
    });
    const types = result.rows.map((row) => row.requirement.document_type);
    expect(types).not.toContain('income_verification');
    expect(types).not.toContain('ita_voucher');
    expect(result.missingCount).toBe(0);
  });

  it('counts funding-family rows when agency funding applies and they are missing', () => {
    const result = apprenticeDocumentChecklist(barberRequirements, uploadedCore, true, {
      fundingDocumentsApply: true,
    });
    expect(result.rows.map((row) => row.requirement.document_type)).toContain('ita_voucher');
    // income_verification + ita_voucher missing; conditionals never count.
    expect(result.missingCount).toBe(2);
  });

  it('keeps legacy counting when no scope is supplied', () => {
    const result = apprenticeDocumentChecklist(barberRequirements, uploadedCore, true);
    expect(result.missingCount).toBe(2);
  });
});

describe('resolveLearnerDocumentScope', () => {
  const base = {
    id: 'enr-1',
    status: 'active',
    enrollment_state: 'active',
    program_slug: 'barber-apprenticeship',
    total_program_fee: 4980,
    balance_remaining: 4380,
    amount_paid: 600,
    amount_paid_cents: null,
  };

  it('applies funding documents for an active WIOA enrollment', () => {
    const scope = resolveLearnerDocumentScope([
      { ...base, funding_source: 'wioa', funding_pathway: null },
    ]);
    expect(scope.workforceFunded).toBe(true);
    expect(scope.fundingDocumentsApply).toBe(true);
  });

  it('does not apply funding documents for a self-pay enrollment', () => {
    const scope = resolveLearnerDocumentScope([
      { ...base, funding_source: 'self_pay', funding_pathway: null },
    ]);
    expect(scope.workforceFunded).toBe(false);
    expect(scope.fundingDocumentsApply).toBe(false);
  });

  it('does not apply funding documents once the enrollment is paid in full', () => {
    const scope = resolveLearnerDocumentScope([
      {
        ...base,
        funding_source: 'wioa',
        funding_pathway: null,
        balance_remaining: 0,
        amount_paid: 4980,
      },
    ]);
    expect(scope.paidInFull).toBe(true);
    expect(scope.fundingDocumentsApply).toBe(false);
  });

  it('does not treat employer sponsorship as agency funding', () => {
    expect(isWorkforceAgencyFunding('employer_paid')).toBe(false);
    expect(isWorkforceAgencyFunding('scholarship')).toBe(false);
    expect(isWorkforceAgencyFunding('wioa')).toBe(true);
    expect(isWorkforceAgencyFunding('WIOA Adult')).toBe(true);
    expect(isWorkforceAgencyFunding('workone')).toBe(true);
  });

  it('ignores non-active enrollments', () => {
    const scope = resolveLearnerDocumentScope([
      { ...base, funding_source: 'wioa', funding_pathway: null, status: 'withdrawn', enrollment_state: 'withdrawn' },
    ]);
    expect(scope.fundingDocumentsApply).toBe(false);
  });
});


it('uses the same beauty scope for tasks and upload choices, with transfer evidence optional', () => {
  const requirements = [
    ...barberRequirements,
    { document_type: 'drug_screen', is_required: true },
    { document_type: 'physical_exam', is_required: true },
    { document_type: 'cpr_card', is_required: true },
  ];
  const scope = { programSlug: 'barber-apprenticeship', fundingDocumentsApply: false };
  expect(scopeApprenticeUploadTypes(requirements, scope)).toEqual([
    { document_type: 'government_id', is_required: true },
    { document_type: 'transfer_hours_documentation', is_required: false },
  ]);
  expect(apprenticeDocumentChecklist(requirements, uploadedCore, true, scope).missingCount).toBe(0);
  expect(scopeApprenticeUploadTypes(requirements, {
    programSlug: 'medical-assistant', fundingDocumentsApply: true,
  })).toContainEqual({ document_type: 'drug_screen', is_required: true });
});

it('does not borrow an agency funding requirement from a different paid enrollment', () => {
  expect(resolveLearnerDocumentScope([
    { id: 'beauty', status: 'active', funding_source: 'self_pay', total_program_fee: 100, balance_remaining: 50 },
    { id: 'health', status: 'active', funding_source: 'wioa', total_program_fee: 100, balance_remaining: 0 },
  ]).fundingDocumentsApply).toBe(false);
});

it('offers applicable grant paperwork during onboarding and excludes a withdrawn enrollment', () => {
  const enrollment = { id: 'grant', funding_source: 'workforce_ready_grant', total_program_fee: 100 };
  const activeScope = resolveLearnerDocumentScope([{ ...enrollment, enrollment_state: 'onboarding' }]);
  const types = scopeApprenticeUploadTypes(
    [{ document_type: 'income_verification', is_required: true }],
    { programSlug: 'barber-apprenticeship', fundingDocumentsApply: activeScope.fundingDocumentsApply },
  );
  expect(types).toEqual([{ document_type: 'income_verification', is_required: true }]);
  expect(resolveLearnerDocumentScope([{ ...enrollment, enrollment_state: 'withdrawn' }]).fundingDocumentsApply).toBe(false);
});
