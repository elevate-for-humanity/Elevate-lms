import { createLessonDesign } from '../lib/ultimate-course-builder/instructional/lesson-designer';
import type { UltimateCompetency, UltimateCredentialProfile } from '../lib/ultimate-course-builder/core/types';

declare const describe: any;
declare const it: any;
declare const expect: any;

// Regression test for ULTIMATE_AUTHORED_BLUEPRINT_OR_INSTRUCTIONAL_SOURCES_REQUIRED error
// Ensures that lesson design creation does not fail on missing learning objectives
// when prerequisites are properly handled.
describe('Lesson Designer Regression Test', () => {
  it('should generate lesson design without failing on learning_objectives', () => {
    const profile: UltimateCredentialProfile = {
      authority: 'Test Authority',
      version: '1.0.0',
      id: 'test-profile-id',
    };

    const competency: UltimateCompetency = {
      id: 'test-competency-id',
      title: 'Test Competency',
      description: 'A test competency for regression testing',
      category: 'Test Category',
      level: 'Beginner',
    };

    const design = createLessonDesign(profile, competency);

    // Verify that objectives are correctly set
    expect(design.objectives).toHaveLength(1);
    expect(design.objectives[0]).toContain('Demonstrate mastery of Test Competency');

    // Verify that prerequisites are initialized as empty array
    expect(design.prerequisites).toHaveLength(0);

    // Verify that sequence includes expected steps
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
      'recap'
    ];
    expect(design.sequence).toEqual(expectedSteps);
  });
});