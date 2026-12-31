import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';

// Mock the DelegationRouter to ensure consistent role-agent mapping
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

  it('should handle missing executor gracefully without throwing', async () => {
    // Arrange
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant-1', userId: 'user-1' };
    
    // Act & Assert
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');
    
    // Verify that the result contains a seam-pending status for roles lacking executors
    expect(result.contributions).toBeDefined();
    // Since no executors are registered, all roles should have "seam-pending" status
    // This ensures the system does not crash when executors are absent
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