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

  it('should handle task execution without throwing unhandled promise rejection', async () => {
    // Arrange
    const mockExecutor = vi.fn().mockResolvedValue({ output: 'success', verdict: 'pass' });
    surface.registerExecutor(AIAgent.ZORA, mockExecutor);

    // Act & Assert
    await expect(surface.runUnifiedTask('task-123', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task')).resolves.toBeDefined();
  });
});