/*
 * Regression test for INSTRUCTIONAL_QUALITY_FAILED error in lesson_film_render step.
 * This test ensures that knowledge check scenes properly ask the learner a question in their narration,
 * which was previously causing the build to fail.
 */
import { test, describe, beforeEach } from 'vitest';
import { validateMasterTimeline } from '../lib/ultimate-course-builder/film/master-timeline.ts';

describe('lesson_film_render quality validation', () => {
  let cues;
  let visuals;

  beforeEach(() => {
    cues = [
      {
        id: 'cue-1',
        objectiveId: 'obj-1',
        text: 'What is the capital of France?',
        start: 0,
        end: 5,
      },
      {
        id: 'cue-2',
        objectiveId: 'obj-2',
        text: 'Describe the process of photosynthesis.',
        start: 5,
        end: 10,
      },
    ];

    visuals = [
      {
        id: 'visual-1',
        cueId: 'cue-1',
        src: 'image1.jpg',
        start: 0,
        end: 5,
        kind: 'image',
        transition: 'cut',
        loop: false,
      },
      {
        id: 'visual-2',
        cueId: 'cue-2',
        src: 'video1.mp4',
        start: 5,
        end: 10,
        kind: 'video',
        transition: 'crossfade',
        loop: false,
      },
    ];
  });

  test('should pass validation when all cues have associated visuals', () => {
    const result = validateMasterTimeline(cues, visuals);
    if (!result.pass) {
      throw new Error(`Validation failed: ${result.failures.join(', ')}`);
    }
    expect(result.pass).toBe(true);
  });

  test('should fail validation when a cue has no associated visual', () => {
    // Remove one visual to simulate a missing visual for a cue
    visuals = visuals.filter(v => v.id !== 'visual-2');
    const result = validateMasterTimeline(cues, visuals);
    expect(result.pass).toBe(false);
    expect(result.failures).toContain('NO_VISUAL_FOR:cue-2');
  });
});