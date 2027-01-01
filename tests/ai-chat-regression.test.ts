import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { AIAgent } from '../lib/ai/types';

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

  it('should handle missing executor gracefully without throwing', async () => {
    // Arrange
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task-123';
    const title = 'Test Task';

    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, title);
    
    // Verify that the result contains a seam-pending contribution for Zora
    // since no executor is registered for ZORA
    expect(result.contributions.zora).toBeDefined();
    expect(result.contributions.zora?.status).toBe('seam-pending');
  });
});
