import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';
import { createConsolidatedResult } from '../../../lib/ai/unified/consolidated-result';

// Mock the DelegationRouter to control agent assignments
vi.mock('../../../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.REPAIR }),
  })),
}));

describe('SharedChatSurface', () => {
  let surface: SharedChatSurface;

  beforeEach(() => {
    surface = new SharedChatSurface(new InMemorySharedMemory());
  });

  it('should handle missing executor gracefully by marking role as seam-pending', async () => {
    // Arrange
    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // Act
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Assert
    expect(result.taskId).toBe(taskId);
    expect(result.scope).toEqual(scope);
    expect(result.title).toBe(title);
    
    // Check that the repair role is marked as seam-pending
    const repairContribution = result.contributions.repair;
    expect(repairContribution).toBeDefined();
    expect(repairContribution.status).toBe('seam-pending');
    
    // Verify other roles are also seam-pending since no executors are registered
    expect(result.contributions.check?.status).toBe('seam-pending');
    expect(result.contributions.produce?.status).toBe('seam-pending');
    expect(result.contributions.verify?.status).toBe('seam-pending');
  });
});