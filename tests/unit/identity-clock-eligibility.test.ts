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
    });
  });

  it('accepts a complete approved ID + selfie package for a new apprentice', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('back'), approvedPart('selfie'),
    ])).toEqual({ eligible: true, basis: 'secure_identity_verified', selfieOutstanding: false });
  });

  it('accepts a passport front plus selfie', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front', 'passport'), approvedPart('selfie', 'passport'),
    ])).toEqual({ eligible: true, basis: 'secure_identity_verified', selfieOutstanding: false });
  });

  it('does not accept an incomplete or pending ID package for a new apprentice', () => {
    // Front approved, back missing, selfie still pending: the missing back of
    // the government ID (a non-photo requirement) still blocks clock-in.
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'),
      pendingPart('selfie'),
    ])).toEqual({ eligible: false, basis: 'identity_required', selfieOutstanding: true });
  });

  // Owner policy (Dec 7, 2026): the selfie photo never gates clock-in.
  it('allows clock-in with an approved ID and NO selfie on file', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('back'),
    ])).toEqual({ eligible: true, basis: 'secure_identity_verified', selfieOutstanding: true });
  });

  it('allows clock-in with an approved passport and no selfie', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front', 'passport'),
    ])).toEqual({ eligible: true, basis: 'secure_identity_verified', selfieOutstanding: true });
  });

  it('allows clock-in while the selfie is submitted but still unverified', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('back'), pendingPart('selfie'),
    ])).toEqual({ eligible: true, basis: 'secure_identity_verified', selfieOutstanding: true });
  });

  it('still blocks when the selfie is approved but the ID back is missing', () => {
    // The selfie alone never substitutes for the government ID document.
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      approvedPart('front'), approvedPart('selfie'),
    ])).toEqual({ eligible: false, basis: 'identity_required', selfieOutstanding: false });
  });

  it('still blocks a new apprentice with no identity documents at all', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, []))
      .toEqual({ eligible: false, basis: 'identity_required', selfieOutstanding: true });
  });

  it('still blocks when the ID front itself is only pending', () => {
    expect(evaluateIdentityClockEligibility(IDENTITY_TIMECLOCK_ENFORCEMENT_AT, [
      pendingPart('front'), pendingPart('back'), approvedPart('selfie'),
    ])).toEqual({ eligible: false, basis: 'identity_required', selfieOutstanding: false });
  });
});
