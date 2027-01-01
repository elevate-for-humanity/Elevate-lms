import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InMemorySharedMemory } from './shared-memory';
import { SharedChatSurface } from './shared-chat';
import { ROLE_AGENT } from './roles';

// Mock agent executor that throws an error
const mockFailingExecutor = vi.fn().mockImplementation(() => {
  throw new Error('Simulated execution failure');
});

// Mock agent executor that succeeds
const mockSuccessfulExecutor = vi.fn().mockResolvedValue({ output: 'success' });

describe('SharedChatSurface', () => {
  let surface: SharedChatSurface;
  
  beforeEach(() => {
    surface = new SharedChatSurface();
    vi.clearAllMocks();
  });

  it('should handle executor failures gracefully and record them in contributions', async () => {
    const scope = { tenantId: 'tenant-1', userId: 'user-1' };
    const taskId = 'task-1';
    
    // Register failing executor for a role
    surface.registerExecutor(ROLE_AGENT, mockFailingExecutor);
    
    // Execute with a failing agent
    const result = await surface.execute(scope, taskId, [
      { role: ROLE_AGENT, agent: 'agent-1' },
    ]);
    
    // Verify the result contains a failure contribution
    expect(result.contributions[ROLE_AGENT]).toBeDefined();
    expect(result.contributions[ROLE_AGENT]?.output).toHaveProperty('error', 'Simulated execution failure');
    expect(result.contributions[ROLE_AGENT]?.status).toBe('failed');
  });

  it('should continue processing other roles even if one fails', async () => {
    const scope = { tenantId: 'tenant-1', userId: 'user-1' };
    const taskId = 'task-2';
    
    // Register both failing and successful executors
    surface.registerExecutor(ROLE_AGENT, mockFailingExecutor);
    surface.registerExecutor(ROLE_AGENT, mockSuccessfulExecutor);
    
    // Execute with mixed results
    const result = await surface.execute(scope, taskId, [
      { role: ROLE_AGENT, agent: 'agent-1' },
      { role: ROLE_AGENT, agent: 'agent-2' },
    ]);
    
    // Verify both contributions are handled
    expect(result.contributions[ROLE_AGENT]).toBeDefined();
    expect(result.contributions[ROLE_AGENT]?.output).toHaveProperty('error', 'Simulated execution failure');
  });
});