import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { createConsolidatedResult } from '../lib/ai/unified/consolidated-result';

// Mock the DelegationRouter to ensure consistent role-agent mapping
vi.mock('../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.ZORA }),
  })),
}));

describe('AI Chat Regression Test', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle task execution with missing executor gracefully', async () => {
    // Arrange
    const mockScope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task-123';
    const title = 'Test Task';

    // Act
    const result = await surface.runUnifiedTask(taskId, mockScope, title);

    // Assert
    expect(result.taskId).toBe(taskId);
    expect(result.scope).toEqual(mockScope);
    expect(result.title).toBe(title);
    
    // Verify that the result contains a seam-pending contribution for each role
    // since no executors are registered
    for (const role of ['repair', 'check', 'produce', 'verify']) {
      const contribution = result.contributions[role as keyof typeof result.contributions];
      expect(contribution).toBeDefined();
      expect(contribution?.status).toBe('seam-pending');
    }
  });
});