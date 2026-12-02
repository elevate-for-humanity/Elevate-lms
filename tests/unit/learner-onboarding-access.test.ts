import { describe, expect, it } from 'vitest';
import { hasAuthorizedLearnerOnboarding } from '@/lib/enrollment/onboarding-access';

describe('onboarding enrollment authorization', () => {
  it('allows an explicitly authorized onboarding record without asserting funding or course access', () => {
    expect(hasAuthorizedLearnerOnboarding({ status: 'pending', enrollment_state: 'onboarding' })).toBe(true);
  });
  it.each([null, { status: 'pending', enrollment_state: 'applied' }, { status: 'pending', enrollment_state: 'pending_funding_verification' }])('does not authorize unapproved applications from their existence alone: %j', enrollment => {
    expect(hasAuthorizedLearnerOnboarding(enrollment)).toBe(false);
  });
  it.each(['withdrawn', 'revoked', 'suspended', 'cancelled', 'rejected', 'inactive', 'refunded'])('denies inactive status even if a prior onboarding state remains: %s', status => {
    expect(hasAuthorizedLearnerOnboarding({ status, enrollment_state: 'onboarding' })).toBe(false);
    expect(hasAuthorizedLearnerOnboarding({ status: 'active', enrollment_state: status })).toBe(false);
  });
  it.each(['revoked_at', 'cancelled_at', 'suspended_at', 'refunded_at'])('denies %s even when status fields are stale', field => {
    expect(hasAuthorizedLearnerOnboarding({ status: 'pending', enrollment_state: 'onboarding', [field]: '2026-12-02T12:00:00Z' })).toBe(false);
  });
  it.each(['orientation', 'active', 'enrolled'])('retains onboarding for existing admitted learners: %s', enrollment_state => {
    expect(hasAuthorizedLearnerOnboarding({ status: 'active', enrollment_state })).toBe(true);
  });
});
