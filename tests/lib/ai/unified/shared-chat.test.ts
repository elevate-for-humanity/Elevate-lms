import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';

describe('SharedChatSurface', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle missing executors gracefully without throwing', async () => {
    // Arrange
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    
    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');
    
    // Verify that the result contains seam-pending contributions
    // for all roles since no executors are registered
    expect(result.taskId).toBe(taskId);
    expect(result.scope).toEqual(scope);
    
    // Check that each role has a seam-pending status
    for (const role of ['repair', 'check', 'produce', 'verify']) {
      const contribution = result.contributions[role as keyof typeof result.contributions];
      expect(contribution?.status).toBe('seam-pending');
    }
  });
});