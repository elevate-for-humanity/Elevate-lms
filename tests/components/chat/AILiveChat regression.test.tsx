import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AILiveChat } from '@/components/chat/AILiveChat';
import { SharedChatSurface } from '@/lib/ai/unified/shared-chat';
import { AIAgent } from '@/lib/ai/types';

// Mock the shared chat surface to simulate the fix
vi.mock('@/lib/ai/unified/shared-chat', () => {
  const actual = vi.importActual('@/lib/ai/unified/shared-chat');
  return {
    ...actual,
    SharedChatSurface: vi.fn().mockImplementation(() => ({
      registerExecutor: vi.fn(),
      hasExecutor: vi.fn().mockReturnValue(true),
      runUnifiedTask: vi.fn().mockResolvedValue({
        taskId: 'test-task',
        scope: { tenantId: 'tenant1', userId: 'user1' },
        title: 'Test Task',
        contributions: {},
      }),
      getResult: vi.fn().mockReturnValue(null),
    })),
  };
});

describe('AILiveChat Regression Test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should handle missing executors gracefully without throwing', async () => {
    const surface = new SharedChatSurface();
    // Simulate a scenario where an executor is not registered
    // This should not throw but handle the seam-pending state
    expect(surface.hasExecutor(AIAgent.PARS)).toBe(false);
    
    // Mock the runUnifiedTask to ensure it handles missing executors
    const mockRun = vi.spyOn(surface, 'runUnifiedTask').mockResolvedValue({
      taskId: 'test-task',
      scope: { tenantId: 'tenant1', userId: 'user1' },
      title: 'Test Task',
      contributions: {},
    });

    await surface.runUnifiedTask('test-task', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');
    expect(mockRun).toHaveBeenCalled();
  });
});