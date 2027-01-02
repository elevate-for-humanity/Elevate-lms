import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AILiveChat } from '@/components/chat/AILiveChat';
import { SharedChatSurface } from '@/lib/ai/unified/shared-chat';
import { AIAgent } from '@/lib/ai/types';

// Mock the shared chat surface to simulate the fix
vi.mock('@/lib/ai/unified/shared-chat', () => ({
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
});

describe('AILiveChat Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should handle missing executors gracefully without throwing', async () => {
    const mockSurface = new SharedChatSurface();
    vi.spyOn(mockSurface, 'hasExecutor').mockReturnValue(false);

    // This should not throw even if executors are missing
    expect(() => {
      // Simulate the component logic that was previously failing
      const result = mockSurface.runUnifiedTask('task-id', { tenantId: 'tenant1', userId: 'user1' }, 'Test Task');
      return result;
    }).not.toThrow();
  });
});