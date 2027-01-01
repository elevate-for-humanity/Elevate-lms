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
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // Act
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Assert
    expect(result.contributions).toBeDefined();
    // Check that at least one role is marked as seam-pending
    const pendingRoles = Object.entries(result.contributions)
      .filter(([, contribution]) => contribution.status === 'seam-pending');
    expect(pendingRoles.length).toBeGreaterThan(0);
  });
});