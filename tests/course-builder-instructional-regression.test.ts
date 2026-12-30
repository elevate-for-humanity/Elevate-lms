import { describe, it, expect } from 'vitest';
import { createLessonDesign } from '../lib/ultimate-course-builder/instructional/lesson-designer';
import type { UltimateCompetency, UltimateCredentialProfile } from '../lib/ultimate-course-builder/core/types';

describe('Course Builder Instructional Regression Test', () => {
  it('should correctly generate lesson design with learning objectives', () => {
    const profile: UltimateCredentialProfile = {
      authority: 'Test Authority',
      version: '1.0.0',
      id: 'test-profile-id',
    };

    const competency: UltimateCompetency = {
      id: 'test-competency-id',
      title: 'Test Competency',
      description: 'A test competency for regression testing',
      category: 'Technical Skill',
      level: 'Beginner',
    };

    const design = createLessonDesign(profile, competency);

    // Ensure objectives are properly set
    expect(design.objectives).toHaveLength(1);
    expect(design.objectives[0]).toContain('Demonstrate mastery of Test Competency');

    // Ensure prerequisites are initialized as empty array
    expect(design.prerequisites).toHaveLength(0);

    // Ensure sequence includes expected steps
    const expectedSteps = [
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
    ];
    expect(design.sequence).toEqual(expectedSteps);

    // Ensure instructor script is initialized as empty string
    expect(design.instructorScript).toBe('');

    // Ensure storyboard is initialized as empty array
    expect(design.storyboard).toHaveLength(0);
  });
});