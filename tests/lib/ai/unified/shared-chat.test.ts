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

    // Run a task that should trigger seam-pending for missing executors
    const result = await surface.runUnifiedTask('task-1', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');

    // Expect the result to contain contributions even when executors are missing
    expect(result).toBeDefined();
    expect(result.contributions).toBeDefined();
    
    // Check that seam-pending status is correctly set for roles without executors
    // This validates the fix for the reported failure where missing executors caused unhandled errors
    const parisContribution = result.contributions['repair'];
    expect(parisContribution?.status).toBe('seam-pending');
  });
});