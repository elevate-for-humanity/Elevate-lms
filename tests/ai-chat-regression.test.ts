import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { DelegationRouter } from '../lib/ai/unified/delegation-router';

// Mock the executor to simulate a failure scenario
vi.mock('../lib/ai/unified/executors', () => ({
  // This mock ensures we can test the behavior when executors are missing
  // and the "seam-pending" status is correctly handled.
}));

describe('AI Chat Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle missing executors gracefully by marking roles as seam-pending', async () => {
    // Arrange
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // Act
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Assert
    expect(result.taskId).toBe(taskId);
    expect(result.scope).toEqual(scope);
    expect(result.title).toBe(title);

    // Verify that all roles are marked as seam-pending since no executors are registered
    for (const role of ['repair', 'check', 'produce', 'verify']) {
      const contribution = result.contributions[role as keyof typeof result.contributions];
      expect(contribution).toBeDefined();
      expect(contribution?.status).toBe('seam-pending');
    }
  });
});