import { describe, it, expect } from 'vitest';
import { SharedChatSurface } from '../../lib/ai/unified/shared-chat';
import { InMemorySharedMemory } from '../../lib/ai/unified/shared-memory';
import { UnifiedRole } from '../../lib/ai/unified/roles';

// Regression test for issue where chat surface fails to handle executor errors properly
// This test ensures that when an agent executor throws an error, the surface
// correctly records the failure and continues processing other roles.
describe('AI Chat Regression Test', () => {
  it('should handle executor failures gracefully and continue processing', async () => {
    const surface = new SharedChatSurface();
    const scope = { tenantId: 'test-tenant', courseId: 'test-course' };
    
    // Register a mock executor that fails for one role but succeeds for another
    const failingRole: UnifiedRole = 'admissions';
    const succeedingRole: UnifiedRole = 'studio';
    
    surface.registerExecutor(failingRole, async () => {
      throw new Error('Simulated executor failure');
    });
    
    surface.registerExecutor(succeedingRole, async () => ({
      output: { message: 'Success from studio' },
      verdict: 'pass',
    }));
    
    const result = await surface.runTask({
      scope,
      taskId: 'test-task',
      roles: [failingRole, succeedingRole],
      memory: new InMemorySharedMemory(),
    });
    
    // Verify that the failing role is marked as failed
    expect(result.contributions[failingRole]).toBeDefined();
    expect(result.contributions[failingRole]?.status).toBe('failed');
    
    // Verify that the succeeding role is processed correctly
    expect(result.contributions[succeedingRole]).toBeDefined();
    expect(result.contributions[succeedingRole]?.status).toBe('completed');
    expect(result.contributions[succeedingRole]?.output).toEqual({ message: 'Success from studio' });
  });
});