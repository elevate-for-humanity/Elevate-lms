import { describe, expect, it } from 'vitest';
import {
  apprenticeDocumentChecklist,
  isLearnerUploadRequirement,
} from '@/lib/apprenticeship/document-checklist';
const requirements = [
  { document_type: 'government_id', is_required: true },
  { document_type: 'apprenticeship_agreement', is_required: false },
  { document_type: 'employer_verification', is_required: true },
  { document_type: 'transfer_hours_documentation', is_required: false },
  { document_type: 'itin_documentation', is_required: false },
];
describe('shared apprentice document checklist', () => {
  it('requires the electronic agreement independently of upload configuration', () => {
    const result = apprenticeDocumentChecklist(
      requirements,
      [{ document_type: 'government_id', status: 'verified' }],
      false,
    );
    expect(result.requiredCount).toBe(2);
    expect(result.missingCount).toBe(1);
    expect(result.completeCount).toBe(1);
    expect(result.rows.map((row) => row.requirement.document_type)).toEqual(['government_id']);
    expect(result.submittedOptionalRows).toEqual([]);
  });
  it('preserves approved evidence when a newer pending duplicate exists', () => {
    const result = apprenticeDocumentChecklist(
      requirements,
      [
        { document_type: 'government_id', status: 'pending' },
        { document_type: 'government_id', status: 'accepted' },
      ],
      true,
    );
    expect(result.missingCount).toBe(0);
    expect(result.rows[0].status).toBe('complete');
    expect(result.rows[0].document?.status).toBe('accepted');
  });
  it('does not count pending or rejected evidence as approved', () => {
    for (const status of ['pending', 'rejected']) {
      expect(
        apprenticeDocumentChecklist(
          requirements,
          [{ document_type: 'government_id', status }],
          true,
        ).missingCount,
      ).toBe(1);
    }
  });

  it('keeps missing required evidence actionable while omitting absent optional uploads', () => {
    const result = apprenticeDocumentChecklist(requirements, [], true);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      requirement: { document_type: 'government_id', is_required: true },
      document: undefined,
      status: 'missing',
    });
    expect(result.submittedOptionalRows).toEqual([]);
    expect(result.requiredCount).toBe(2);
    expect(result.missingCount).toBe(1);
  });

  it.each(['pending', 'rejected', 'expired', 'approved'])(
    'preserves submitted optional evidence with status %s without blocking completion',
    (status) => {
      const documents = [
        { document_type: 'government_id', status: 'approved' },
        { document_type: 'transfer_hours_documentation', status, file_name: 'prior-hours.pdf' },
      ];
      const original = structuredClone(documents);
      const result = apprenticeDocumentChecklist(requirements, documents, true);

      expect(result.rows.map((row) => row.requirement.document_type)).toEqual(['government_id']);
      expect(result.submittedOptionalRows).toHaveLength(1);
      expect(result.submittedOptionalRows[0].document).toBe(documents[1]);
      expect(result.submittedOptionalRows[0].requirement.document_type).toBe(
        'transfer_hours_documentation',
      );
      expect(result.requiredCount).toBe(2);
      expect(result.missingCount).toBe(0);
      expect(result.completeCount).toBe(2);
      expect(documents).toEqual(original);
    },
  );

  it('preserves the approved optional record when a newer pending copy exists', () => {
    const accepted = {
      document_type: 'itin_documentation',
      status: 'pending',
      verification_status: 'accepted',
      file_name: 'accepted-letter.pdf',
    };
    const result = apprenticeDocumentChecklist(
      requirements,
      [
        { document_type: 'government_id', status: 'approved' },
        { document_type: 'itin_documentation', status: 'pending', file_name: 'new-copy.pdf' },
        accepted,
      ],
      true,
    );

    expect(result.submittedOptionalRows).toHaveLength(1);
    expect(result.submittedOptionalRows[0].document).toBe(accepted);
    expect(result.submittedOptionalRows[0].status).toBe('complete');
    expect(result.missingCount).toBe(0);
  });

  it.each(['transfer_hours_documentation', 'itin_documentation'])(
    'keeps %s eligible for an explicit optional upload',
    (document_type) => {
      expect(isLearnerUploadRequirement({ document_type })).toBe(true);
    },
  );

  it('honors a non-conditional requirement explicitly configured as required', () => {
    const result = apprenticeDocumentChecklist(
      [{ document_type: 'proof_of_address', is_required: true }],
      [],
      true,
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].status).toBe('missing');
    expect(result.missingCount).toBe(1);
    expect(result.submittedOptionalRows).toEqual([]);
  });

  it('does not confirm completion when requirements are unconfigured', () => {
    expect(apprenticeDocumentChecklist([], [], true).configured).toBe(false);
  });
});
