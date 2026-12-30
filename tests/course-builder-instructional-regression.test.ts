import { describe, it, expect } from 'vitest';
import { createLessonDesign } from '../lib/ultimate-course-builder/instructional/lesson-designer';
import type { UltimateCompetency, UltimateCredentialProfile } from '../lib/ultimate-course-builder/core/types';

describe('Course Builder Instructional Regression Test', () => {
  it('should generate a valid lesson design with proper objectives and prerequisites', () => {
    const profile: UltimateCredentialProfile = {
      authority: 'Test Authority',
      version: '1.0',
      id: 'test-profile-id',
    };

    const competency: UltimateCompetency = {
      id: 'test-competency-id',
      title: 'Test Competency',
      description: 'A test competency for regression testing',
      category: 'Technical Skills',
    };

    const design = createLessonDesign(profile, competency);

    // Verify the design contains expected fields
    expect(design.competencyId).toBe('test-competency-id');
    expect(design.objectives).toHaveLength(1);
    expect(design.objectives[0]).toContain('Test Competency');
    expect(design.prerequisites).toHaveLength(0);
    expect(design.sequence).toEqual([
      'why_it_matters',
      'terminology',
      'explanation',
      'demonstration',
      'guided_practice',
      'knowledge_check',
      'independent_practice',
      'mistakes_and_corrections',
      'assessment',
      'remediation',
      'recap',
    ]);
    expect(design.instructorScript).toBe('');
    expect(design.storyboard).toHaveLength(0);
  });
});