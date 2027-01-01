import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';

// Mock the DelegationRouter to control agent assignments
vi.mock('../../../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.PARIS }),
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
    const title = 'Test Task';

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, title);
    
    // Verify that the result contains a seam-pending status for roles without executors
    expect(result.contributions).toBeDefined();
    // Check that at least one role has a seam-pending status
    const hasSeamPending = Object.values(result.contributions).some(contrib => 
      contrib.status === 'seam-pending'
    );
    expect(hasSeamPending).toBe(true);
  });
});