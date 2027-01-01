import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SharedChatSurface } from '../lib/ai/unified/shared-chat';
import { AIAgent } from '../lib/ai/types';
import { InMemorySharedMemory } from '../lib/ai/unified/shared-memory';
import { DelegationRouter } from '../lib/ai/unified/delegation-router';
import { UNIFIED_ROLES, ROLE_AGENT } from '../lib/ai/unified/roles';

// Mock the executor to simulate a failure scenario
const mockExecutor = vi.fn();

const setupSurfaceWithMockExecutors = () => {
  const memory = new InMemorySharedMemory();
  const router = new DelegationRouter();
  const surface = new SharedChatSurface(memory, router);

  // Register mock executors for all agents
  Object.values(AIAgent).forEach(agent => {
    if (agent !== AIAgent.PARS) {
      surface.registerExecutor(agent, mockExecutor);
    }
  });

  return surface;
};

describe('AI Chat Regression Test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should handle task execution with failures without crashing', async () => {
    const surface = setupSurfaceWithMockExecutors();

    // Simulate an executor throwing an error
    mockExecutor.mockRejectedValueOnce(new Error('Simulated executor failure'));

    const scope = { tenantId: 'tenant1', userId: 'user1' };
    const taskId = 'task123';
    const title = 'Test Task';

    // This should not crash even if one executor fails
    const result = await surface.runUnifiedTask(taskId, scope, title);

    // Verify that the result contains contributions from all roles
    expect(result).toBeDefined();
    expect(Object.keys(result.contributions)).toHaveLength(UNIFIED_ROLES.length);

    // Check that the failed role has a proper failure record
    const failedRole = UNIFIED_ROLES.find(role => {
      const agent = ROLE_AGENT[role];
      return agent === AIAgent.PARS; // Assuming PARS is the one that fails
    });

    if (failedRole) {
      const contribution = result.contributions[failedRole];
      expect(contribution).toBeDefined();
      expect(contribution.output).toHaveProperty('error');
    }
  });
});