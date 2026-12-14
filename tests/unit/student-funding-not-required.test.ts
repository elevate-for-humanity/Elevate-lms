import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  enrollmentAllowsProgress,
  isFundingVerificationPending,
} from '@/lib/enrollment/enrollment-flow';

/**
 * Owner directive, Dec 14, 2026: "They don't need funding paperwork in
 * their dashboard. Take that out of every student dashboard as a
 * requirement."
 *
 * Funding paperwork and funding verification are a staff/agency
 * back-office matter between Elevate and the funder. For EVERY student:
 * - no funding step, checklist item, or confirmation in the student
 *   dashboard / onboarding flow;
 * - no access or progress gate (lessons, workbook, course completion,
 *   certificates) based on student-supplied funding paperwork or on
 *   funding_confirmed / funding_verified flags.
 *
 * These tests pin the progress predicate the LMS completion routes share
 * and contract-check the student surfaces so the requirement cannot creep
 * back in.
 */

const read = (rel: string) => readFileSync(rel, 'utf8');

describe('enrollmentAllowsProgress — funding never gates a student', () => {
  it('a funding-verification-pending enrollment (checkout shape: status pending + state) makes full progress', () => {
    // This is the exact row the enrollment checkout writes for a student
    // who requested agency funding (WIOA/WRG): status 'pending',
    // enrollment_state 'pending_funding_verification'. Before this fix the
    // lesson-complete route answered 403 "Enrollment is not active".
    expect(
      enrollmentAllowsProgress({
        status: 'pending',
        enrollment_state: 'pending_funding_verification',
      }),
    ).toBe(true);
  });

  it('a funding-verification-pending status alone makes full progress', () => {
    expect(
      enrollmentAllowsProgress({
        status: 'pending_funding_verification',
        enrollment_state: null,
      }),
    ).toBe(true);
  });

  it('funding flags are not consulted: an active enrollment with no funding source and unverified funding progresses', () => {
    // The predicate takes only status/enrollment_state — a student with
    // funding_confirmed=false, funding_verified=false and no funding
    // source on file is indistinguishable from any other active student.
    expect(
      enrollmentAllowsProgress({ status: 'active', enrollment_state: 'active' }),
    ).toBe(true);
    expect(
      enrollmentAllowsProgress({ status: 'confirmed', enrollment_state: null }),
    ).toBe(true);
  });

  it('non-funding holds still hold: pending_approval and inactive states do not progress', () => {
    expect(
      enrollmentAllowsProgress({ status: 'pending_approval', enrollment_state: null }),
    ).toBe(false);
    expect(
      enrollmentAllowsProgress({ status: 'pending', enrollment_state: 'onboarding' }),
    ).toBe(false);
    expect(
      enrollmentAllowsProgress({ status: 'revoked', enrollment_state: 'revoked' }),
    ).toBe(false);
    expect(enrollmentAllowsProgress(null)).toBe(false);
    expect(enrollmentAllowsProgress(undefined)).toBe(false);
  });

  it('isFundingVerificationPending recognizes both storage shapes and nothing else', () => {
    expect(
      isFundingVerificationPending({
        status: 'pending',
        enrollment_state: 'pending_funding_verification',
      }),
    ).toBe(true);
    expect(
      isFundingVerificationPending({
        status: 'pending_funding_verification',
        enrollment_state: 'active',
      }),
    ).toBe(true);
    expect(
      isFundingVerificationPending({ status: 'active', enrollment_state: 'active' }),
    ).toBe(false);
    expect(isFundingVerificationPending(null)).toBe(false);
  });
});

describe('student surfaces carry no funding requirement (source contracts)', () => {
  it('the onboarding hub has no funding step and no funding completion logic', () => {
    const hub = read('apps/marketing/app/onboarding/learner/page.tsx');
    expect(hub).not.toContain("id: 'funding'");
    expect(hub).not.toContain('Confirm Funding Source');
    expect(hub).not.toContain('resolveFundingStep');
    expect(hub).not.toContain('fundingState');
  });

  it('the learner funding page is a redirect back to the hub, not a form', () => {
    const page = read('apps/marketing/app/onboarding/learner/funding/page.tsx');
    expect(page).toContain("redirect('/onboarding/learner')");
    expect(page).not.toContain('complete-step');
    expect(page).not.toContain('Confirm Funding Source');
  });

  it('the complete-step handler accepts no funding step and writes no funding state', () => {
    const handler = read('lib/onboarding/complete-step-handler.ts');
    expect(handler).not.toContain("'funding',");
    expect(handler).not.toContain('funding_confirmed');
    expect(handler).not.toContain('hasVerifiedStateFunding');
  });

  it('the LMS dashboard renders no funding checklist', () => {
    const dashboard = read('apps/lms/app/lms/(app)/dashboard/page.tsx');
    expect(dashboard).not.toContain('WorkOneChecklist');
    expect(dashboard).not.toContain('Your Funding Checklist');
    expect(dashboard).not.toContain('pending_workone');
  });

  it('the student documents page collects no funding evidence', () => {
    const documents = read('apps/marketing/app/onboarding/learner/documents/page.tsx');
    expect(documents).not.toContain('income_proof');
    expect(documents).not.toContain('selective_service');
    expect(documents).not.toContain('funding evidence');
  });

  it('the enrollment-pending page never presents funding as a lock or asks for proof of funding', () => {
    const pending = read('apps/lms/app/lms/(app)/enrollment-pending/page.tsx');
    expect(pending).not.toContain('Funding Verification Required');
    expect(pending).not.toContain('proof of funding');
    expect(pending).not.toContain('locked until an administrator confirms your funding');
    expect(pending).toContain('isFundingVerificationPending');
  });

  it('the funding review form is retired: no student submission writes funding state', () => {
    const confirm = read('apps/marketing/app/funding/confirm/page.tsx');
    expect(confirm).not.toContain('participant_funding_authorizations');
    expect(confirm).not.toContain('requestFundingReview');
    expect(confirm).not.toContain('funding_confirmed');
  });

  it('the LMS completion routes contain no funding-verification block', () => {
    const lesson = read('apps/lms/app/api/lessons/[lessonId]/complete/route.ts');
    expect(lesson).not.toContain("enrollmentStatus === 'pending_funding_verification'");
    expect(lesson).toContain('enrollmentAllowsProgress');
    const course = read('apps/lms/app/api/courses/[courseId]/complete/route.ts');
    expect(course).not.toContain("'pending_funding_verification'");
    const certs = read('apps/lms/app/api/certificates/generate/route.ts');
    expect(certs).not.toContain('pending_funding_verification');
  });

  it('the funding-pending notification assigns the student no funding tasks', () => {
    const notifications = read('lib/notifications/enrollment-notifications.ts');
    expect(notifications).not.toContain('Keep your documents ready');
    expect(notifications).not.toContain('Contact your WorkOne office if needed');
  });
});
