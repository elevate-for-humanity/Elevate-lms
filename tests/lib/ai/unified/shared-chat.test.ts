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
    // Register only one executor to simulate partial setup
    surface.registerExecutor(AIAgent.PARIS, async () => ({ output: 'test' }));

    // This should not throw even if some executors are missing
    const result = await surface.runUnifiedTask('task-1', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');
    
    // Expect that the result contains contributions for all roles
    // Even if some roles don't have executors, they should be marked as seam-pending
    expect(result).toBeDefined();
    
    // Check that the result has a valid structure
    expect(Object.keys(result.contributions)).toHaveLength(4); // All unified roles
  });
});