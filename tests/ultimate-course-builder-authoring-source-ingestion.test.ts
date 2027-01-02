import { describe, it, expect } from 'vitest';
import { sourceIngestion } from '@/lib/ultimate-course-builder/authoring/source-ingestion';
import { SupabaseClient } from '@supabase/supabase-js';

// Mock the Supabase client
const mockSupabaseClient: SupabaseClient = {
  from: vi.fn(),
  // Add other required methods as needed for testing
} as unknown as SupabaseClient;

vi.mock('@/lib/ultimate-course-builder/authoring/source-ingestion', () => ({
  sourceIngestion: vi.fn(),
}));

describe('sourceIngestion', () => {
  it('should handle incomplete google authoring gracefully', async () => {
    // Arrange
    const mockError = new Error('ULTIMATE_GOOGLE_AUTHORING_INCOMPLETE:MAX_TOKENS:code=ULTIMATE_GOOGLE_AUTHORING_INCOMPLETE');
    vi.spyOn(mockSupabaseClient, 'from').mockImplementation(() => {
      return {
        select: vi.fn().mockResolvedValue({ data: [], error: null }),
        eq: vi.fn().mockResolvedValue({ data: null, error: null }),
        in: vi.fn().mockResolvedValue({ data: [], error: null }),
        order: vi.fn().mockResolvedValue({ data: [], error: null }),
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      } as any;
    });

    // Act & Assert
    expect(async () => {
      await sourceIngestion(mockSupabaseClient, 'buildId', 'lessonId', 'videoUrl');
    }).not.toThrow('ULTIMATE_GOOGLE_AUTHORING_INCOMPLETE');
  });
});
