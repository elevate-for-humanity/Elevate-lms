import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { DelegationRouter } from '../lib/ai/unified/delegation-router';
import { UNIFIED_ROLES } from '../lib/ai/unified/roles';

// Mock the executor to simulate a failure scenario
const mockExecutor = vi.fn();

const mockScope = {
  tenantId: 'tenant123',
  userId: 'user456',
};

const taskId = 'task-789';

describe('AI Chat Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    vi.clearAllMocks();
    surface = new SharedChatSurface(new InMemorySharedMemory(), new DelegationRouter());
    surface.registerExecutor(AIAgent.PARIS, mockExecutor);
  });

  it('should handle executor failures gracefully without crashing', async () => {
    // Simulate an executor throwing an error
    mockExecutor.mockRejectedValueOnce(new Error('Executor failed'));

    // This should not crash the system but should record the failure
    const result = await surface.runUnifiedTask(taskId, mockScope, 'Test Task');

    // Verify that the result contains a failure for the role that had the executor error
    expect(result).toBeDefined();
    expect(result.contributions).toBeDefined();

    // Check that at least one role has a failure status
    const rolesWithFailures = Object.entries(result.contributions)
      .filter(([_, contribution]) => contribution?.status === 'failed')
      .map(([role, _]) => role);

    expect(rolesWithFailures.length).toBeGreaterThanOrEqual(1);
  });
});