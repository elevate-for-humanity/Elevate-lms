import { describe, expect, it } from 'vitest';
import {
  interviewDocumentTitle,
  selectInterviewDocumentRequirements,
  type InterviewDocumentRequirement,
} from '@/lib/paris/interview-document-requirements';

const row = (patch: Partial<InterviewDocumentRequirement>): InterviewDocumentRequirement => ({
  id: Math.random().toString(36).slice(2),
  document_type: 'government_id',
  name: null,
  required: true,
  is_required: true,
  due_stage: 'application',
  program_id: null,
  ...patch,
});

describe('selectInterviewDocumentRequirements (Dec 7, 2026 sweep fix)', () => {
  it('excludes enrollment-stage documents from the intake interview', () => {
    const result = selectInterviewDocumentRequirements(
      [
        row({ document_type: 'government_id', due_stage: 'enrollment' }),
        row({ document_type: 'proof_of_residency', due_stage: 'application' }),
        row({ document_type: 'resume', due_stage: null }),
      ],
      { programSlug: 'hvac-technician', fundingDocumentsApply: true },
    );
    expect(result.map((r) => r.document_type)).toEqual(['proof_of_residency', 'resume']);
  });

  it('dedupes generic + program-specific rows, preferring the program row', () => {
    const generic = row({ document_type: 'proof_of_address', name: null });
    const specific = row({ document_type: 'proof_of_address', program_id: 'prog-1', name: 'Proof of address (program)' });
    const result = selectInterviewDocumentRequirements([generic, specific], {
      programSlug: 'cna',
      fundingDocumentsApply: false,
    });
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(specific.id);
  });

  it('drops funding-family documents when agency funding does not apply', () => {
    const rows = [row({ document_type: 'income_verification' })];
    expect(
      selectInterviewDocumentRequirements(rows, { programSlug: 'cna', fundingDocumentsApply: false }),
    ).toHaveLength(0);
    expect(
      selectInterviewDocumentRequirements(rows, { programSlug: 'cna', fundingDocumentsApply: true }),
    ).toHaveLength(1);
  });

  it('drops beauty-unrelated documents for beauty apprenticeships', () => {
    const rows = [row({ document_type: 'physical', due_stage: 'application' })];
    expect(
      selectInterviewDocumentRequirements(rows, {
        programSlug: 'barber-apprenticeship',
        fundingDocumentsApply: false,
      }),
    ).toHaveLength(0);
  });
});

describe('interviewDocumentTitle', () => {
  it('prefers the row name and otherwise uses a human label', () => {
    expect(interviewDocumentTitle(row({ name: 'Proof of address' }))).toBe('Proof of address');
    expect(interviewDocumentTitle(row({ document_type: 'government_id' }))).toBe(
      'Government-issued photo ID',
    );
    expect(interviewDocumentTitle(row({ document_type: 'id_verification' }))).toBe(
      'Id verification',
    );
  });
});
