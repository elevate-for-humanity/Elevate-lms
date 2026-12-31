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
    // Ensure no executor is registered for any agent
    // This should not throw even if executors are missing
    const result = await surface.runUnifiedTask('task-123', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');
    
    // Expect that the result is created and contains contributions with seam-pending status
    expect(result).toBeDefined();
    expect(result.taskId).toBe('task-123');
    
    // Check that each role has a seam-pending status
    for (const role of ['repair', 'check', 'produce', 'verify']) {
      const contribution = result.contributions[role as keyof typeof result.contributions];
      expect(contribution).toBeDefined();
      expect(contribution.status).toBe('seam-pending');
    }
  });
});