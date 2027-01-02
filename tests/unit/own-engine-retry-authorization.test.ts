import { describe, expect, it } from 'vitest';
import { mayAutoRetryOwnEngineTask } from '../../lib/devstudio/own-engine/retry-authorization';

describe('OwnEngine retry authorization', () => {
  it('permits an explicitly non-approval-gated engineering attempt', () => {
    expect(mayAutoRetryOwnEngineTask({
      requires_approval: false,
      approval_status: 'not_required',
    })).toBe(true);
  });

  it.each([
    { requires_approval: true, approval_status: 'pending' },
    { requires_approval: true, approval_status: 'approved' },
    { requires_approval: false, approval_status: 'approved' },
    { requires_approval: false, approval_status: 'pending' },
    { requires_approval: false, approval_status: 'rejected' },
    { requires_approval: false, approval_status: null },
    { requires_approval: null, approval_status: 'not_required' },
  ])('never carries a prior approval into a fresh Cloud retry: %j', (input) => {
    expect(mayAutoRetryOwnEngineTask(input)).toBe(false);
  });

});
