import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../lib/ai/types';
import { InMemorySharedMemory } from '../../lib/ai/unified/shared-memory';

// Mock the DelegationRouter to control agent assignments
vi.mock('../../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.ZORA }),
  })),
}));

describe('SharedChatSurface Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle missing executor gracefully without throwing', async () => {
    // Arrange
    const mockScope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, mockScope, title);
    
    // Verify that the result contains a seam-pending contribution for each role
    expect(result.contributions).toBeDefined();
    for (const role in result.contributions) {
      expect(result.contributions[role]).toBeDefined();
      expect(result.contributions[role].status).toBe('seam-pending');
    }
  });
});