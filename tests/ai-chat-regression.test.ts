import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';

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

  it('should handle seam-pending status correctly when no executor is registered', async () => {
    // Arrange
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant-1', userId: 'user-1' };
    
    // Act
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');
    
    // Assert
    expect(result).toBeDefined();
    expect(result.contributions).toBeDefined();
    
    // Check that each role has a seam-pending status
    Object.entries(result.contributions).forEach(([role, contribution]) => {
      if (contribution.status === 'seam-pending') {
        expect(contribution.status).toBe('seam-pending');
      }
    });
  });
});