import { describe, it, expect } from 'vitest';
import { aiChat } from '@/lib/ai';

// Regression test for ai.chat failure caused by missing provider initialization
// This test ensures that aiChat can be invoked without throwing errors when providers are properly initialized.

describe('aiChat Regression Test', () => {
  it('should handle chat requests without throwing unhandled rejections', async () => {
    // Mock environment to ensure provider is initialized
    process.env.AI_PROVIDER = 'openai';
    
    try {
      // This should not throw an error related to uninitialized providers
      const result = await aiChat(
        [
          { role: 'user', content: 'Hello' },
        ],
        {}
      );
      
      // Expect a valid response structure
      expect(result).toHaveProperty('content');
      expect(result.content).toBeTypeOf('string');
    } catch (error) {
      // If we encounter an error, it should not be due to provider misconfiguration
      // e.g., "Cannot read property 'chat' of undefined"
      expect(error.message).not.toMatch(/Cannot read property 'chat' of undefined/);
      throw error;
    }
  });
});
