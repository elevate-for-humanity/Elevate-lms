import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/unified/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { createConsolidatedResult } from '../lib/ai/unified/consolidated-result';

// Mock the DelegationRouter to simulate a scenario where an agent is not registered
vi.mock('../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.PARIS }),
  })),
}));

describe('AI Chat Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle seam-pending contributions correctly without throwing', async () => {
    // Arrange
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const title = 'Test Task';

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, title);
    
    // Verify that the result contains seam-pending contributions
    // and does not crash
    expect(result).toBeDefined();
    expect(result.taskId).toBe(taskId);
    
    // Check that each role has a seam-pending status
    for (const role of ['repair', 'check', 'produce', 'verify']) {
      const contribution = result.contributions[role as keyof typeof result.contributions];
      expect(contribution).toBeDefined();
      expect(contribution?.status).toBe('seam-pending');
    }
  });
});