import { describe, it, expect, vi } from 'vitest';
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
  it('should handle missing executor gracefully without throwing', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    // Ensure no executors are registered
    expect(surface.hasExecutor(AIAgent.PARIS)).toBe(false);

    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // This should not throw even with missing executors
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Verify that the result contains seam-pending contributions
    expect(result.contributions).toBeDefined();
    // Check that at least one role has a seam-pending status
    const hasSeamPending = Object.values(result.contributions).some(contrib => 
      contrib?.status === 'seam-pending'
    );
    expect(hasSeamPending).toBe(true);
  });
});