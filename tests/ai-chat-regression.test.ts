import { describe, it, expect, vi } from 'vitest';
import { aiChat } from '@/lib/ai';
import { createAdminChatClient } from '@/lib/ai/admin-chat-client';

// Mock the OpenAI client to simulate the failure scenario
vi.mock('openai', () => {
  const mockOpenAI = vi.fn();
  mockOpenAI.prototype.chat = {
    completions: {
      create: vi.fn(),
    },
  };
  return {
    default: mockOpenAI,
  };
});

const mockApiKey = 'sk-1234567890abcdef';

describe('aiChat Regression Test', () => {
  it('should handle invalid API key gracefully without crashing', async () => {
    // Arrange
    const invalidApiKey = '';
    const mockClient = createAdminChatClient(invalidApiKey);
    
    // Act & Assert
    expect(() => {
      createAdminChatClient(invalidApiKey);
    }).toThrow('OPENAI_API_KEY not configured');
  });

  it('should properly initialize with valid API key', () => {
    // Arrange
    const validApiKey = 'sk-validkey1234567890';
    
    // Act
    const client = createAdminChatClient(validApiKey);
    
    // Assert
    expect(client).toBeDefined();
  });
});