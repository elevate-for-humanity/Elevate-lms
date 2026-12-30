import { describe, it, expect } from 'vitest';
import { acquireTeachingMedia } from '../lib/ultimate-course-builder/media/media-acquisition';
import type { TeachingVisualRequirement, UltimateMediaCandidate } from '../lib/ultimate-course-builder/media/media-director';

// Mock implementations for testing
const mockSource = {
  search: async (req: TeachingVisualRequirement): Promise<UltimateMediaCandidate[]> => {
    // Simulate a scenario where license verification fails
    return [
      {
        id: 'mock-candidate-1',
        matchScore: 0.95,
        licenseVerified: false, // This should cause an error
      },
    ];
  },
  acquire: async (candidate: UltimateMediaCandidate): Promise<UltimateMediaCandidate> => {
    return {
      ...candidate,
      licenseVerified: false, // Simulate acquisition failure
    };
  },
};

const mockLibrary = {
  store: async (input: { candidate: UltimateMediaCandidate; acquired: UltimateMediaCandidate }): Promise<UltimateMediaCandidate> => {
    return input.acquired;
  },
};

describe('ULTIMATE_SCENE_LICENSE_RELEVANCE_ASSIGNMENT_REQUIRED regression test', () => {
  it('should throw an error when media license is not verified during acquisition', async () => {
    const requirement: TeachingVisualRequirement = {
      purpose: 'instructional',
      category: 'visual',
      description: 'Chef at a professional prep station',
    };

    await expect(
      acquireTeachingMedia(requirement, [mockSource], mockLibrary)
    ).rejects.toThrow('ULTIMATE_MEDIA_LICENSE_EVIDENCE_REQUIRED');
  });
});