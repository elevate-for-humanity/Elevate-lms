import { describe, it, expect, vi, beforeEach } from 'vitest';
import { aiChat } from '@/lib/ai';
import { createAdminChatClient } from '@/lib/ai/admin-chat-client';

// Mock the OpenAI client to simulate the failure scenario
vi.mock('openai', () => {
  const mockOpenAI = vi.fn().mockImplementation(() => ({
    chat: {
      completions: {
        create: vi.fn(),
      },
    },
  }));

  return {
    default: mockOpenAI,
  };
});

vi.spyOn(console, 'error').mockImplementation(() => {});

describe('aiChat Regression Test', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('should handle invalid API key gracefully without crashing', async () => {
    // Arrange
    const invalidApiKey = '';
    const mockClient = createAdminChatClient(invalidApiKey);
    
    // Act & Assert
    expect(() => {
      createAdminChatClient(invalidApiKey);
    }).toThrow('OPENAI_API_KEY not configured');
  });

  it('should not throw when valid API key is provided', async () => {
    // Arrange
    const validApiKey = 'sk-1234567890abcdef';
    
    // Act & Assert
    expect(() => {
      createAdminChatClient(validApiKey);
    }).not.toThrow();
  });
});
