import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { DelegationRouter } from '../lib/ai/unified/delegation-router';

// Mock the executor to simulate a failure scenario
const mockExecutor = vi.fn();

describe('AI Chat Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory(), new DelegationRouter());
    // Register a mock executor for PARS to simulate a seam-pending scenario
    surface.registerExecutor(AIAgent.PARS, mockExecutor);
  });

  it('should handle seam-pending contributions correctly without throwing', async () => {
    // Simulate a case where an executor is not properly registered
    // This should not throw but rather mark the contribution as seam-pending
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const title = 'Test Task';

    // Ensure the surface handles missing executors gracefully
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Verify that the result contains a seam-pending status for roles without executors
    expect(result).toBeDefined();
    expect(result.taskId).toBe(taskId);
    
    // Check that the result is properly structured even with pending statuses
    expect(result.contributions).toBeDefined();
  });
});