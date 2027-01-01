import { describe, it, expect } from 'vitest';
import { ultimateSceneLicenseRelevanceAssignmentRequired } from '../lib/ultimate-course-builder/instructional/teaching-visual';

describe('ultimateSceneLicenseRelevanceAssignmentRequired', () => {
  it('should handle visual assignment with valid license relevance', () => {
    const result = ultimateSceneLicenseRelevanceAssignmentRequired({
      acquisition: {
        runId: '3d3494e7-6a9e-44f4-97e7-7d9332d8d981',
        browserUrl: '/studio/browser?acquisitionRunId=3d3494e7-6a9e-44f4-97e7-7d9332d8d981',
        gapCount: 4,
      },
      assignments: [
        {
          sceneId: 'scene:seg-why-it-matters',
          assetId: 'instructional-visual-request:scene:seg-why-it-matters',
          relevanceReason: 'Instructional visual supporting: EMT kneeling beside an adult manikin with an assessment kit, transitioning to an on-screen title card for Patient ',
        },
      ],
    });

    // Should not throw an error and should return a valid structure
    expect(result).toBeDefined();
    expect(result.acquisition).toEqual({
      runId: '3d3494e7-6a9e-44f4-97e7-7d9332d8d981',
      browserUrl: '/studio/browser?acquisitionRunId=3d3494e7-6a9e-44f4-97e7-7d9332d8d981',
      gapCount: 4,
    });
    expect(result.assignments).toHaveLength(1);
    expect(result.assignments[0].sceneId).toBe('scene:seg-why-it-matters');
    expect(result.assignments[0].assetId).toBe('instructional-visual-request:scene:seg-why-it-matters');
    expect(result.assignments[0].relevanceReason).toContain('EMT kneeling beside an adult manikin');
  });
});