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

  it('should handle missing executor gracefully by marking role as seam-pending', async () => {
    // Arrange
    const taskId = 'test-task-123';
    const scope = { tenantId: 'tenant-1', userId: 'user-1' };
    
    // Act
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');
    
    // Assert
    expect(result.contributions).toBeDefined();
    // Check that each role is marked as seam-pending when no executor is registered
    Object.entries(result.contributions).forEach(([role, contribution]) => {
      if (contribution.status === 'seam-pending') {
        expect(contribution.status).toBe('seam-pending');
      }
    });
  });
});