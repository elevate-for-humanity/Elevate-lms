import { createLessonDesign } from '../lib/ultimate-course-builder/instructional/lesson-designer';
import type { UltimateCompetency, UltimateCredentialProfile } from '../lib/ultimate-course-builder/core/types';

describe('lesson-designer regression test', () => {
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
    };

    const result = createLessonDesign(profile, competency);

    expect(result.competencyId).toBe('test-competency-id');
    expect(result.objectives).toHaveLength(1);
    expect(result.objectives[0]).toContain('Test Competency');
    expect(result.prerequisites).toHaveLength(0);
    expect(result.sequence).toEqual([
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
    expect(result.instructorScript).toBe('');
    expect(result.storyboard).toHaveLength(0);
  });
});