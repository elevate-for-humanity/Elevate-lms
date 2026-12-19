import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideSeatTimeGate } from '@/lib/lms/seat-time-policy';

const completionRoute = readFileSync(
  'apps/lms/app/api/lessons/[lessonId]/complete/route.ts',
  'utf8',
);

describe('seat-time gate policy (approved Dec 18, 2026)', () => {
  it('apprentice/RTI-scoped shortfall stays blocked with required vs actual', () => {
    const decision = decideSeatTimeGate({
      apprenticeScoped: true,
      effectiveSeconds: 30,
      minimumSeconds: 90,
    });
    expect(decision).toEqual({ outcome: 'blocked', required: 90, actual: 30 });
  });

  it('non-apprentice self-paced shortfall becomes a recorded exception, never a block', () => {
    const decision = decideSeatTimeGate({
      apprenticeScoped: false,
      effectiveSeconds: 30,
      minimumSeconds: 90,
    });
    expect(decision).toEqual({ outcome: 'exception', required: 90, actual: 30 });
  });

  it('meeting the floor is satisfied for both scopes', () => {
    expect(
      decideSeatTimeGate({ apprenticeScoped: true, effectiveSeconds: 90, minimumSeconds: 90 }),
    ).toEqual({ outcome: 'satisfied' });
    expect(
      decideSeatTimeGate({ apprenticeScoped: false, effectiveSeconds: 400, minimumSeconds: 90 }),
    ).toEqual({ outcome: 'satisfied' });
  });

  it('the completion route blocks only in the apprentice branch', () => {
    expect(completionRoute).toContain('decideSeatTimeGate');
    const blockedBranch = completionRoute.slice(
      completionRoute.indexOf("seatTimeDecision.outcome === 'blocked'"),
      completionRoute.indexOf("seatTimeDecision.outcome === 'exception'"),
    );
    expect(blockedBranch).toContain("'Minimum time requirement not met'");
    expect(blockedBranch).toContain('status: 403');
    expect(blockedBranch).toContain('required: seatTimeDecision.required');
    expect(blockedBranch).toContain('actual: seatTimeDecision.actual');
  });

  it('the completion route records self-paced completions and routes the exception to PARIS with the audit note', () => {
    const exceptionStart = completionRoute.indexOf("seatTimeDecision.outcome === 'exception'");
    const exceptionBranch = completionRoute.slice(
      exceptionStart,
      completionRoute.indexOf('recordStepCompletion', exceptionStart),
    );
    expect(exceptionBranch).toContain('reportCourseBlockToParis');
    expect(exceptionBranch).toContain("kind: 'seat_time_exception'");
    expect(exceptionBranch).toContain('requiredSeconds: seatTimeDecision.required');
    expect(exceptionBranch).toContain('actualSeconds: seatTimeDecision.actual');
    expect(exceptionBranch).not.toContain('status: 403');
    // The completion itself is recorded and the exception rides the response.
    expect(completionRoute).toContain('recordStepCompletion');
    expect(completionRoute).toContain('...(seatTimeException ? { seatTimeException } : {})');
  });
});
