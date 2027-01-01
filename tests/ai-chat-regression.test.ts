import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { AIAgent } from '../lib/ai/types';

// Mock the executor to simulate a failure scenario
const mockExecutor = vi.fn();

describe('AI Chat Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
    // Register a mock executor for PARS to simulate a failure case
    surface.registerExecutor(AIAgent.PARS, mockExecutor);
  });

  it('should handle task execution failure gracefully without crashing', async () => {
    // Simulate an executor that throws an error
    mockExecutor.mockRejectedValueOnce(new Error('Simulated executor failure'));

    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant123', userId: 'user456' };

    // This should not crash but handle the error gracefully
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');

    // Verify that the result contains a failed contribution for the role that had the error
    expect(result.contributions).toBeDefined();
    // Check that at least one role has a failed status
    const hasFailed = Object.values(result.contributions).some(contrib => 
      contrib?.status === 'failed'
    );
    expect(hasFailed).toBe(true);
  });
});