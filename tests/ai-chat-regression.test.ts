import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { DelegationRouter } from '../lib/ai/unified/delegation-router';

// Mock the executor to simulate a failure scenario
const mockExecutor = vi.fn();

const setupSurfaceWithMockExecutor = () => {
  const memory = new InMemorySharedMemory();
  const router = new DelegationRouter();
  const surface = new SharedChatSurface(memory, router);

  // Register a mock executor for a specific agent
  surface.registerExecutor(AIAgent.PARIS, mockExecutor);

  return { surface, memory };
};

describe('AI Chat Regression Test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should handle task execution failure gracefully without crashing', async () => {
    const { surface } = setupSurfaceWithMockExecutor();

    // Simulate an executor that throws an error
    mockExecutor.mockRejectedValueOnce(new Error('Simulated executor failure'));

    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };

    // This should not crash but should record the failure
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');

    // Verify that the result contains a failure for the role that had the executor
    expect(result.contributions).toHaveProperty('repair');
    expect(result.contributions.repair?.output).toEqual({ error: 'Simulated executor failure' });
    expect(result.contributions.repair?.status).toBe('failed');
  });
});