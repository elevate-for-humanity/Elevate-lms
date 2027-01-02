/* Regression test for INSTRUCTIONAL_QUALITY_FAILED fix in narration checkpoint repair */
import { describe, it, expect } from 'vitest';
import { reviewedSceneEvidence } from '../lib/ultimate-course-builder/instructional/reviewed-scene-evidence.ts';

describe('reviewedSceneEvidence narrative quality checks', () => {
  it('should reject scenes with "worked example" narration that does not actually work an example', () => {
    const scene = {
      sceneType: 'demonstration',
      visualRequirement: 'show how to shampoo hair',
    };
    
    const asset = {
      visual_observation: {
        method: 'sampled-frame-inspection',
        contentSha256: 'a'.repeat(64),
        reviewedAt: '2026-12-23T16:24:16.865527Z',
        sampleFractions: [0.5],
        scope: 'Visible actions at sampled times only.',
        visibleActions: [
          'shampoo hair', // This should be accepted
          'work example', // This should be rejected
        ],
      },
      content_sha256: 'a'.repeat(64),
    };
    
    const result = reviewedSceneEvidence(scene, asset);
    expect(result).toBeNull();
  });

  it('should accept scenes with valid worked example narration', () => {
    const scene = {
      sceneType: 'demonstration',
      visualRequirement: 'show how to shampoo hair',
    };
    
    const asset = {
      visual_observation: {
        method: 'sampled-frame-inspection',
        contentSha256: 'b'.repeat(64),
        reviewedAt: '2026-12-23T16:24:16.865527Z',
        sampleFractions: [0.5],
        scope: 'Visible actions at sampled times only.',
        visibleActions: [
          'shampoo hair', // This should be accepted
          'work example step by step', // This should be accepted
        ],
      },
      content_sha256: 'b'.repeat(64),
    };
    
    const result = reviewedSceneEvidence(scene, asset);
    expect(result).not.toBeNull();
    expect(result?.matchedActions).toContain('shampoo hair');
  });
});