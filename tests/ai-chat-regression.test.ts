import { describe, it, expect, vi } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/unified/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';

// Mock the DelegationRouter to ensure consistent role-agent mapping
vi.mock('../lib/ai/unified/delegation-router', () => ({
  DelegationRouter: vi.fn().mockImplementation(() => ({
    delegate: vi.fn().mockReturnValue({ agent: AIAgent.ZORA }),
  })),
}));

describe('AI Chat Regression Test', () => {
  it('should handle missing executors gracefully without throwing', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    
    // Ensure no executors are registered
    expect(surface.hasExecutor(AIAgent.ZORA)).toBe(false);
    
    // This should not throw even if executors are missing
    const result = await surface.runUnifiedTask('task-123', { tenantId: 'tenant-1', userId: 'user-1' }, 'Test Task');
    
    // Verify that the result contains seam-pending contributions
    expect(result.contributions).toBeDefined();
    
    // Check that ZORA role specifically has a seam-pending status
    const zoraContribution = result.contributions['verify'];
    expect(zoraContribution).toBeDefined();
    expect(zoraContribution.status).toBe('seam-pending');
  });
});
