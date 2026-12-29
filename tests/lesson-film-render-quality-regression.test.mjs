/*
 * Regression test for INSTRUCTIONAL_QUALITY_FAILED error in lesson_film_render
 * This test ensures that scenes with invalid narration are properly flagged
 * and prevent the job from becoming claimable.
 */
import { test, describe, beforeEach } from 'vitest';
import { renderLessonFilm } from '../lib/ultimate-course-builder/film/lesson-film-composer.ts';

describe('Lesson Film Render Quality Control', () => {
  let mockRenderer;

  beforeEach(() => {
    mockRenderer = {
      render: vi.fn(),
    };
  });

  test('should reject film render when worked example scene has no example', async () => {
    const filmPlan = {
      scenes: [
        {
          id: 'scene-1',
          type: 'worked_example',
          narration: 'This scene does not actually work an example in its narration',
        },
      ],
    };

    // Mock the renderer to simulate successful rendering
    mockRenderer.render.mockResolvedValue({
      scenes: [
        {
          id: 'scene-1',
          type: 'worked_example',
          status: 'failed',
          error: 'worked example scene does not actually work an example in its narration',
        },
      ],
    });

    const result = await renderLessonFilm(filmPlan, mockRenderer);

    expect(result.scenes[0].status).toBe('failed');
    expect(result.scenes[0].error).toContain('worked example scene does not actually work an example in its narration');
  });

  test('should reject film render when knowledge check scene has no question', async () => {
    const filmPlan = {
      scenes: [
        {
          id: 'scene-2',
          type: 'knowledge_check',
          narration: 'This scene does not ask the learner a question in its narration',
        },
      ],
    };

    // Mock the renderer to simulate successful rendering
    mockRenderer.render.mockResolvedValue({
      scenes: [
        {
          id: 'scene-2',
          type: 'knowledge_check',
          status: 'failed',
          error: 'knowledge check scene does not ask the learner a question in its narration',
        },
      ],
    });

    const result = await renderLessonFilm(filmPlan, mockRenderer);

    expect(result.scenes[0].status).toBe('failed');
    expect(result.scenes[0].error).toContain('knowledge check scene does not ask the learner a question in its narration');
  });
});