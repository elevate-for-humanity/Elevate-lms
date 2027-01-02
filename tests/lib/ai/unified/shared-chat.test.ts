import { describe, it, expect, vi } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';

describe('SharedChatSurface', () => {
  it('should handle missing executors gracefully without throwing', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    // No executors registered
    const result = await surface.runUnifiedTask('task-1', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');
    
    // Should complete successfully even with missing executors
    expect(result).toBeDefined();
    expect(result.taskId).toBe('task-1');
    
    // All roles should be marked as seam-pending
    for (const role of ['repair', 'check', 'produce', 'verify']) {
      const contribution = result.contributions[role as keyof typeof result.contributions];
      expect(contribution).toBeDefined();
      expect(contribution?.status).toBe('seam-pending');
    }
  });
});