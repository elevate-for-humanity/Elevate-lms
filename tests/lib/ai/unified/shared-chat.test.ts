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

  it('should handle missing executor gracefully without crashing', async () => {
    // Arrange
    const mockScope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // Act
    const result = await surface.runUnifiedTask(taskId, mockScope, title);

    // Assert
    expect(result).toBeDefined();
    expect(result.taskId).toBe(taskId);
    expect(result.title).toBe(title);
    // Verify that seam-pending contributions are recorded
    expect(result.contributions).toHaveProperty('repair');
    expect(result.contributions.repair?.status).toBe('seam-pending');
    expect(result.contributions).toHaveProperty('check');
    expect(result.contributions.check?.status).toBe('seam-pending');
    expect(result.contributions).toHaveProperty('produce');
    expect(result.contributions.produce?.status).toBe('seam-pending');
    expect(result.contributions).toHaveProperty('verify');
    expect(result.contributions.verify?.status).toBe('seam-pending');
  });
});