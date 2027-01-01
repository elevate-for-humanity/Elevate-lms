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
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');
    
    // Verify that the result contains a seam-pending status for roles that lack executors
    expect(result.contributions).toBeDefined();
    // Since no executors are registered, all roles should have seam-pending status
    for (const role in result.contributions) {
      expect(result.contributions[role as keyof typeof result.contributions].status).toBe('seam-pending');
    }
  });
});