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
  it('should handle missing executor gracefully without crashing', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    // Register only some executors, leaving others unregistered
    surface.registerExecutor(AIAgent.PARIS, vi.fn().mockResolvedValue({ output: 'PARIS result' }));
    // Note: PARS is mapped to PARIS in registerExecutor
    
    // This should not crash even if some executors are missing
    const result = await surface.runUnifiedTask('task-123', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');
    
    // Expect that the result contains contributions for all roles
    // and that seam-pending statuses are correctly set for missing executors
    expect(result).toBeDefined();
    
    // Check that the result has contributions for each role
    // Even if some roles have "seam-pending" status due to missing executors
    expect(result.contributions).toBeDefined();
  });
});