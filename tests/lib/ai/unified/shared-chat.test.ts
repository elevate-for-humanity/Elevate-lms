import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';

// Mock the DelegationRouter to control agent assignments
vi.mock('../../../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.ZORA }),
  })),
}));

describe('SharedChatSurface', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle missing executor gracefully without throwing', async () => {
    // Arrange
    const taskId = 'test-task-123';
    const scope = { tenantId: 'tenant-1', userId: 'user-1' };

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');
    
    // Verify that the result contains a seam-pending status for all roles
    // since no executors are registered
    expect(result.contributions).toBeDefined();
    Object.values(result.contributions).forEach(contrib => {
      expect(contrib.status).toBe('seam-pending');
    });
  });
});