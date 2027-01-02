import { describe, it, expect, vi } from 'vitest';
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
  it('should handle missing executor gracefully without throwing', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    // Ensure no executors are registered
    expect(surface.hasExecutor(AIAgent.ZORA)).toBe(false);

    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };

    // This should not throw even with no executor
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');

    // Verify the result contains a seam-pending status for the role
    expect(result.contributions.zora?.status).toBe('seam-pending');
  });
});