import { describe, expect, it } from 'vitest';
import {
  evaluateIdentityClockEligibility,
  IDENTITY_TIMECLOCK_ENFORCEMENT_AT,
} from '../../lib/identity/clock-eligibility';

const approvedPart = (identity_part: string, id_type = 'drivers_license') => ({
  document_type: 'photo_id',
  status: 'approved',
  verification_status: 'verified',
  verified: true,
  verified_by: 'staff-reviewer',
  metadata: { identity_part, id_type },
});

const pendingPart = (identity_part: string, id_type = 'drivers_license') => ({
  document_type: 'photo_id',
  status: 'pending',
  verification_status: 'pending',
  verified: false,
  metadata: { identity_part, id_type },
});

describe('identity timeclock eligibility', () => {
  it('preserves access for the transition cohort', () => {
    expect(evaluateIdentityClockEligibility('2026-09-06T23:59:59.000Z', [])).toEqual({
      eligible: true,
      basis: 'transition_cohort',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    });
  });

  it('accepts a complete approved ID + selfie package for a new apprentice', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('back'), approvedPart('selfie'),
    ])).toEqual({
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    });
  });

  it('accepts a passport front plus selfie', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front', 'passport'), approvedPart('selfie', 'passport'),
    ])).toEqual({
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    });
  });

  it('treats a provider verification as a complete identity package', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [], true)).toEqual({
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    });
  });

  // Owner policy (Dec 7, 2026): the selfie photo never gates clock-in.
  it('allows clock-in with an approved ID and NO selfie on file', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('back'),
    ])).toEqual({
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: true,
      identityDocumentsOutstanding: false,
    });
  });

  it('allows clock-in with an approved passport and no selfie', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front', 'passport'),
    ])).toEqual({
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: true,
      identityDocumentsOutstanding: false,
    });
  });

  it('allows clock-in while the selfie is submitted but still unverified', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('back'), pendingPart('selfie'),
    ])).toEqual({
      eligible: true,
      basis: 'secure_identity_verified',
      selfieOutstanding: true,
      identityDocumentsOutstanding: false,
    });
  });

  // Owner policy (Dec 7, 2026, second step): identity documents do not gate
  // clock-in either — "There does not have to be a gate there." Every
  // scenario below previously returned eligible: false; each now returns
  // eligible: true with the outstanding state reported for follow-up.
  it('allows clock-in with an incomplete ID package (front approved, back missing, selfie pending)', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'),
      pendingPart('selfie'),
    ])).toEqual({
      eligible: true,
      basis: 'identity_outstanding',
      selfieOutstanding: true,
      identityDocumentsOutstanding: true,
    });
  });

  it('allows clock-in when the selfie is approved but the ID back is missing', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('selfie'),
    ])).toEqual({
      eligible: true,
      basis: 'identity_outstanding',
      selfieOutstanding: false,
      identityDocumentsOutstanding: true,
    });
  });

  it('allows clock-in for a new apprentice with no identity documents at all', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, []))
      .toEqual({
        eligible: true,
        basis: 'identity_outstanding',
        selfieOutstanding: true,
        identityDocumentsOutstanding: true,
      });
  });

  it('allows clock-in when the ID front itself is only pending', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      pendingPart('front'), pendingPart('back'), approvedPart('selfie'),
    ])).toEqual({
      eligible: true,
      basis: 'identity_outstanding',
      selfieOutstanding: false,
      identityDocumentsOutstanding: true,
    });
  });

  it('allows clock-in with only the ID front approved (no back, no selfie)', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'),
    ])).toEqual({
      eligible: true,
      basis: 'identity_outstanding',
      selfieOutstanding: true,
      identityDocumentsOutstanding: true,
    });
  });

  // The government ID also arrives keyed as the enrollment requirement
  // type (`government_id` / `identity`): one approved document, no
  // front/back parts. It must read as the ID on file (Dec 9, 2026
  // over-blocking fix — Rebecca Sebree's case).
  const approvedEnrollmentId = (document_type = 'government_id') => ({
    document_type,
    status: 'approved',
    verification_status: 'approved',
    verified: true,
    metadata: { program_slug: 'barber-apprenticeship' },
  });

  it('accepts an approved government_id enrollment document as the ID on file', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedEnrollmentId(),
    ])).toEqual({
      eligible: true,
      basis: 'identity_documents_on_file',
      selfieOutstanding: true,
      identityDocumentsOutstanding: false,
    });
  });

  it('accepts an approved identity-keyed enrollment document as the ID on file', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedEnrollmentId('identity'),
    ])).toEqual({
      eligible: true,
      basis: 'identity_documents_on_file',
      selfieOutstanding: true,
      identityDocumentsOutstanding: false,
    });
  });

  it('clears the selfie follow-up too when a selfie is approved alongside the government_id', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedEnrollmentId(),
      approvedPart('selfie'),
    ])).toEqual({
      eligible: true,
      basis: 'identity_documents_on_file',
      selfieOutstanding: false,
      identityDocumentsOutstanding: false,
    });
  });

  it('reports a staff-verified enrollment requirement as verified evidence', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      { document_type: 'government_id', status: 'verified', verified_by: 'staff-reviewer' },
    ]).basis).toBe('secure_identity_verified');
  });

  it('still reports the ID outstanding when the government_id is only submitted, not approved', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      {
        document_type: 'government_id',
        status: 'submitted',
        verification_status: 'pending',
        verified: false,
        metadata: {},
      },
    ])).toEqual({
      eligible: true,
      basis: 'identity_outstanding',
      selfieOutstanding: true,
      identityDocumentsOutstanding: true,
    });
  });

  it('never returns ineligible on identity grounds, whatever the documents', () => {
    const scenarios: Array<{ createdAt: string | null | undefined; documents: any[]; providerVerified?: boolean }> = [
      { createdAt: IDENTITY_TIMECLOCK_ENFORCEMENT_AT, documents: [] },
      { createdAt: IDENTITY_TIMECLOCK_ENFORCEMENT_AT, documents: [pendingPart('front')] },
      { createdAt: IDENTITY_TIMECLOCK_ENFORCEMENT_AT, documents: [pendingPart('front'), pendingPart('back'), pendingPart('selfie')] },
      { createdAt: IDENTITY_TIMECLOCK_ENFORCEMENT_AT, documents: [approvedPart('selfie')] },
      { createdAt: IDENTITY_TIMECLOCK_ENFORCEMENT_AT, documents: [approvedPart('back')] },
      { createdAt: null, documents: [] },
      { createdAt: undefined, documents: [] },
      { createdAt: IDENTITY_TIMECLOCK_ENFORCEMENT_AT, documents: [], providerVerified: true },
      { createdAt: '2026-09-06T23:59:59.000Z', documents: [] },
    ];
    for (const scenario of scenarios) {
      expect(
        evaluateIdentityClockEligibility(scenario.createdAt, scenario.documents, scenario.providerVerified).eligible,
      ).toBe(true);
    }
  });
});
