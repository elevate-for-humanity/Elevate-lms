import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AILiveChat } from '@/components/chat/AILiveChat';
import { SharedChatSurface } from '@/lib/ai/unified/shared-chat';
import { AIAgent } from '@/lib/ai/types';

// Mock the shared chat surface to isolate the component logic
vi.mock('@/lib/ai/unified/shared-chat', () => ({
  SharedChatSurface: vi.fn(),
});

const mockSurface = {
  registerExecutor: vi.fn(),
  hasExecutor: vi.fn(),
  runUnifiedTask: vi.fn(),
  getResult: vi.fn(),
};

vi.mocked(SharedChatSurface).mockReturnValue(mockSurface);

const mockUseEffect = vi.fn();
vi.mock('react', async () => {
  const actual = await vi.importActual('react');
  return {
    ...actual,
    useEffect: mockUseEffect,
  };
});

describe('AILiveChat Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset the mock implementation
    mockSurface.registerExecutor.mockReset();
    mockSurface.hasExecutor.mockReset();
    mockSurface.runUnifiedTask.mockReset();
    mockSurface.getResult.mockReset();
  });

  it('should initialize the shared chat surface correctly', () => {
    render(<AILiveChat />);
    expect(SharedChatSurface).toHaveBeenCalled();
  });

  it('should register executors for agents when they are available', () => {
    mockSurface.hasExecutor.mockImplementation((agent: AIAgent) => agent === AIAgent.PARIS);
    render(<AILiveChat />);
    expect(mockSurface.registerExecutor).toHaveBeenCalledWith(AIAgent.PARIS, expect.any(Function));
  });

  it('should handle missing executors gracefully', () => {
    mockSurface.hasExecutor.mockReturnValue(false);
    render(<AILiveChat />);
    expect(mockSurface.registerExecutor).not.toHaveBeenCalled();
  });
});