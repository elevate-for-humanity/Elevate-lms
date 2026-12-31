import { describe, it, expect, vi } from 'vitest';
import { SharedChatSurface } from '../../../lib/ai/unified/shared-chat';
import { AIAgent } from '../../../lib/ai/types';
import { InMemorySharedMemory } from '../../../lib/ai/unified/shared-memory';

describe('SharedChatSurface', () => {
  it('should handle missing executors gracefully by marking contributions as seam-pending', async () => {
    const surface = new SharedChatSurface(new InMemorySharedMemory());
    const taskId = 'test-task-id';
    const scope = { tenantId: 'tenant1', userId: 'user1' };

    // Run a task without registering any executors
    const result = await surface.runUnifiedTask(taskId, scope, 'Test Task');

    // Verify that all contributions are marked as seam-pending
    expect(result.contributions.repair?.status).toBe('seam-pending');
    expect(result.contributions.check?.status).toBe('seam-pending');
    expect(result.contributions.produce?.status).toBe('seam-pending');
    expect(result.contributions.verify?.status).toBe('seam-pending');
  });
});