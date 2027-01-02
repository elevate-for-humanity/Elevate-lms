import { describe, it, expect } from 'vitest';
import { reviewedSceneEvidence } from '../lib/ultimate-course-builder/instructional/reviewed-scene-evidence';

describe('reviewedSceneEvidence', () => {
  it('should return null when visual observation is missing or not sampled-frame-inspection', () => {
    // Test case 1: Missing visual observation
    const result1 = reviewedSceneEvidence({}, {});
    expect(result1).toBeNull();

    // Test case 2: Visual observation exists but method is not sampled-frame-inspection
    const result2 = reviewedSceneEvidence(
      {},
      { visual_observation: { method: 'different-method' } }
    );
    expect(result2).toBeNull();
  });

  it('should return proper evidence object when visual observation is valid', () => {
    const scene = {};
    const asset = {
      visual_observation: {
        method: 'sampled-frame-inspection',
        matchedTerms: ['term1', 'term2'],
        requirementCoverage: 0.95,
      },
    };

    const result = reviewedSceneEvidence(scene, asset);
    expect(result).toEqual({
      matchMethod: 'task-compatible',
      matchedTerms: ['term1', 'term2'],
      requirementCoverage: 0.95,
    });
  });
});
