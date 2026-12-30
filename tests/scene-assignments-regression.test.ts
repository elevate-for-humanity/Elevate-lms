import { describe, it, expect } from 'vitest';
import { validateSceneAssignment } from '../lib/ultimate-course-builder/instructional/scene-assignments';

describe('Scene Assignment Validation Regression Test', () => {
  it('should allow valid scene assignments without throwing', () => {
    const validAssignment = {
      sceneId: 'scene:seg-why-matters',
      assetId: 'instructional-visual-request:scene:seg-why-matters',
      relevanceReason: 'Instructional visual supporting: Instructor in clean EMS uniform stands beside an ambulance presentation graphic displaying national trauma statistics',
      licenseStatus: 'approved',
      assignmentStatus: 'assigned',
    };

    expect(() => {
      validateSceneAssignment(validAssignment);
    }).not.to.throw();
  });

  it('should reject invalid scene assignments with appropriate error', () => {
    const invalidAssignment = {
      sceneId: 'scene:seg-why-matters',
      assetId: 'instructional-visual-request:scene:seg-why-matters',
      relevanceReason: 'Invalid reason that does not match the scene',
      licenseStatus: 'pending',
      assignmentStatus: 'failed',
    };

    expect(() => {
      validateSceneAssignment(invalidAssignment);
    }).toThrow('ULTIMATE_SCENE_LICENSE_RELEVANCE_ASSIGNMENT_REQUIRED');
  });
});