import { describe, it, expect } from 'vitest';
import { createLessonDesign } from '../lib/ultimate-course-builder/instructional/lesson-designer';
import type { UltimateCompetency, UltimateCredentialProfile } from '../lib/ultimate-course-builder/core/types';

describe('Course Builder Instructional Regression Test', () => {
  it('should generate a valid lesson design with objectives and prerequisites', () => {
    const profile: UltimateCredentialProfile = {
      authority: 'Test Authority',
      version: '1.0',
      id: 'test-profile-id',
    };

    const competency: UltimateCompetency = {
      id: 'test-competency-id',
      title: 'Test Competency',
      description: 'A test competency for regression testing',
      standards: [],
    };

    const result = createLessonDesign(profile, competency);

    expect(result.competencyId).toBe('test-competency-id');
    expect(result.objectives).toHaveLength(1);
    expect(result.objectives[0]).toContain('Test Competency');
    expect(result.prerequisites).toHaveLength(0);
    expect(result.sequence).toContain('why_it_matters');
    expect(result.sequence).toContain('assessment');
    expect(result.instructorScript).toBe('');
    expect(result.storyboard).toHaveLength(0);
  });
});