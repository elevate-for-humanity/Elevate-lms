import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';
import { createConsolidatedResult } from '../../../lib/ai/unified/consolidated-result';

// Mock the DelegationRouter to ensure consistent role-agent mapping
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
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const title = 'Test Task';

    // Act
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Assert
    expect(result.taskId).toBe(taskId);
    expect(result.scope).toEqual(scope);
    expect(result.title).toBe(title);
    // Verify that the Zora role (which has no executor registered) is marked as seam-pending
    expect(result.contributions.zora?.status).toBe('seam-pending');
  });
});