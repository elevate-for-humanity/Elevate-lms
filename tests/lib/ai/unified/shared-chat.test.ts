import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';
import { createConsolidatedResult } from '../../../lib/ai/unified/consolidated-result';

// Mock the DelegationRouter to ensure consistent agent mapping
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
    const mockScope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, mockScope, title);
    
    // Verify that the result contains a seam-pending status for all roles
    expect(result).toBeDefined();
    expect(result.contributions).toBeDefined();
    
    // Check that each role has a "seam-pending" status
    Object.values(result.contributions).forEach(contrib => {
      if (contrib.status) {
        expect(contrib.status).toBe('seam-pending');
      }
    });
  });
});