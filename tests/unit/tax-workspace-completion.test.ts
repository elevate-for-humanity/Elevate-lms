// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { calculateFederal1040_2026 } from '@/lib/tax-software/calculation/federal-1040-2026';
import {
  canTransitionTracker,
  deriveTrackerState,
  interviewProgress,
  validateInterviewAnswers,
  withTrackerState,
} from '@/lib/tax-software/workspace';
import {
  sniffTaxDocumentType,
  taxDocumentStoragePath,
  validateTaxDocumentUpload,
} from '@/lib/tax-software/documents';
import {
  buildForm8879HandoffPacket,
  buildMailPacket,
  buildReturnReview,
  buildReviewCopyPacket,
} from '@/lib/tax-software/review';

describe('guided intake validation and progress', () => {
  it('accepts known yes/no answers and reports progress for save/resume', () => {
    const result = validateInterviewAnswers({ hasW2: true, hasHsa: false });
    expect(result).toEqual({ answers: { hasW2: true, hasHsa: false } });
    expect(interviewProgress({ hasW2: true, hasHsa: false })).toEqual({
      answered: 2,
      total: 10,
      percent: 20,
    });
  });
  it('rejects unknown questions and non-boolean answers', () => {
    expect(validateInterviewAnswers({ ssn: '123-45-6789' })).toMatchObject({
      error: expect.stringContaining('Unknown interview question'),
    });
    expect(validateInterviewAnswers({ hasW2: 'yes' })).toMatchObject({
      error: expect.stringContaining('must be yes or no'),
    });
    expect(validateInterviewAnswers(null)).toMatchObject({ error: expect.any(String) });
  });
});

describe('fictional QA return: calculate, review, packet', () => {
  // Fictional W-2-only return. Hand check: wages 50510, standard deduction
  // 16100, taxable 34410, tax-table tax 3883, withholding 10268,
  // refund 10268 - 3883 = 6385.
  const calculation = calculateFederal1040_2026({
    filingStatus: 'single',
    wages: [{ wages: 50510, federalWithholding: 10268 }],
  });
  const forms = [
    { code: '1040', name: 'U.S. Individual Income Tax Return' },
    { code: 'W2', name: 'Wage and Tax Statement' },
  ];
  const packetInput = {
    review: buildReturnReview(calculation),
    forms,
    generatedAt: '2026-12-12T00:00:00.000Z',
    signedInWorkspace: true,
  };

  it('calculates the estimate and exposes full 1040 line review', () => {
    const review = packetInput.review;
    expect(review.outcome).toBe('refund');
    expect(review.refundAmount).toBe(6385);
    expect(review.lines).toContainEqual({
      line: '1a',
      label: 'Total amount from Form W-2, box 1',
      amount: 50510,
    });
    expect(review.lines).toContainEqual(
      expect.objectContaining({ line: '15', amount: 34410 }),
    );
    expect(review.lines).toContainEqual(
      expect.objectContaining({ line: '35a', amount: 6385 }),
    );
    expect(review.lines).toContainEqual(
      expect.objectContaining({ line: '37', amount: 0 }),
    );
  });

  it('printable review copy states it is not an IRS submission', () => {
    const packet = buildReviewCopyPacket(packetInput);
    expect(packet).toContain('does not submit it to the IRS');
    expect(packet).toContain('Refund (line 35a): $6,385.00');
    expect(packet).toContain('https://www.irs.gov/refunds');
    expect(packet).not.toMatch(/\d{3}-\d{2}-\d{4}/);
  });

  it('mail packet gives print/sign/mail steps without inventing an address', () => {
    const packet = buildMailPacket(packetInput);
    expect(packet).toContain('PRINT, SIGN AND MAIL PACKET');
    expect(packet).toContain('where-to-file-paper-tax-returns');
    expect(packet).toContain('Taxpayer signature:');
    expect(packet).toContain('handwritten signature');
  });

  it('Form 8879 handoff requires the official form and preparer transmission', () => {
    const packet = buildForm8879HandoffPacket(packetInput);
    expect(packet).toContain('FORM 8879 PREPARER E-FILE HANDOFF');
    expect(packet).toContain('official IRS Form 8879');
    expect(packet).toContain('not filed until the preparer transmits it');
    expect(packet).toContain('Workspace signature authorization: recorded');
  });
});

describe('secure document upload rules', () => {
  const dummyPdf = new TextEncoder().encode('%PDF-1.4 fictional QA document');
  it('accepts a dummy PDF by magic bytes regardless of claimed type', () => {
    expect(sniffTaxDocumentType(dummyPdf)).toEqual({
      mimeType: 'application/pdf',
      extension: 'pdf',
    });
    expect(
      validateTaxDocumentUpload({ size: dummyPdf.length, bytes: dummyPdf, category: 'w2' }),
    ).toMatchObject({ category: 'w2', mimeType: 'application/pdf' });
  });
  it('rejects executables, oversize files, and unknown categories', () => {
    const exe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00]);
    expect(validateTaxDocumentUpload({ size: 4, bytes: exe, category: 'w2' })).toMatchObject({
      error: expect.stringContaining('PDF, JPEG, PNG, or WebP'),
    });
    expect(
      validateTaxDocumentUpload({
        size: 11 * 1024 * 1024,
        bytes: dummyPdf,
        category: 'w2',
      }),
    ).toMatchObject({ error: expect.stringContaining('10 MB') });
    expect(
      validateTaxDocumentUpload({ size: dummyPdf.length, bytes: dummyPdf, category: 'ssn' }),
    ).toMatchObject({ error: expect.stringContaining('document type') });
  });
  it('storage path is owner-first for bucket RLS scoping', () => {
    expect(
      taxDocumentStoragePath({
        userId: 'user-1',
        returnId: 'return-1',
        documentId: 'doc-1',
        fileName: 'My W-2 (2026).pdf',
        extension: 'pdf',
      }),
    ).toBe('user-1/return-1/doc-1-My-W-2-2026.pdf');
  });
});

describe('return/refund tracker', () => {
  it('derives state for pre-tracker returns from calculation and signature', () => {
    expect(deriveTrackerState({})).toBe('in_progress');
    expect(deriveTrackerState({ calculation: { lines: {} } })).toBe('calculated');
    expect(
      deriveTrackerState({ calculation: { lines: {} }, privateProfileComplete: true }),
    ).toBe('signed');
  });
  it('allows honest forward paths and blocks skipping filing', () => {
    expect(canTransitionTracker('signed', 'packet_ready')).toBe(true);
    expect(canTransitionTracker('packet_ready', 'mailed_to_irs')).toBe(true);
    expect(canTransitionTracker('signed', 'preparer_handoff_requested')).toBe(true);
    expect(canTransitionTracker('preparer_handoff_requested', 'preparer_filed')).toBe(true);
    expect(canTransitionTracker('in_progress', 'refund_received')).toBe(false);
    expect(canTransitionTracker('calculated', 'mailed_to_irs')).toBe(false);
  });
  it('records history without dropping other return data', () => {
    const json = withTrackerState(
      { interview: { answers: { hasW2: true } } },
      'calculated',
      'system',
      '2026-12-12T00:00:00.000Z',
    );
    expect(json.interview).toEqual({ answers: { hasW2: true } });
    expect(json.tracker).toMatchObject({
      state: 'calculated',
      history: [{ state: 'calculated', source: 'system' }],
    });
  });
});
