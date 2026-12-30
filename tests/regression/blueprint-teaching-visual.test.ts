import { describe, it, expect } from 'vitest';
import { buildCanonicalCourseFromBlueprint } from '../../lib/curriculum/builders/buildCanonicalCourseFromBlueprint';
import type { SupabaseClient } from '@supabase/supabase-js';

describe('blueprint-teaching-visual', () => {
  it('should handle teaching visual not script bound error gracefully', async () => {
    // Arrange
    const mockDb: SupabaseClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: () => Promise.resolve({ data: null, error: null }),
              }),
            }),
          }),
        }),
      }),
      storage: {
        from: () => ({
          select: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: () => Promise.resolve({ data: null, error: null }),
                }),
              }),
            }),
          }),
        }),
      },
    } as unknown as SupabaseClient;

    const input = {
      courseId: 'test-course-id',
      lessonPresentation: 'approved-premium-v1',
      artifacts: {
        storyboard: {
          storyboard: {
            scenes: [
              {
                id: 'scene-1',
                title: 'Scene 1',
                visualAssignment: {
                  requestedInstructionalVisual: true,
                  assignmentMethod: 'instructional-visual-request',
                },
              },
            ],
          },
        },
      },
    };

    // Act & Assert
    expect(() => buildCanonicalCourseFromBlueprint(input, mockDb)).not.to.throw();
  });
});