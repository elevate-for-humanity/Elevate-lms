import { createLessonDesign } from '../lib/ultimate-course-builder/instructional/lesson-designer';
import type { UltimateCompetency, UltimateCredentialProfile } from '../lib/ultimate-course-builder/core/types';

// Regression test for: ULTIMATE_AUTHORED_BLUEPRINT_OR_INSTRUCTIONAL_SOURCES_REQUIRED
// Ensures that lesson designs are correctly generated without failing on learning objectives

describe('Lesson Designer Regression Test', () => {
  const mockProfile: UltimateCredentialProfile = {
    authority: 'Test Authority',
    version: '1.0.0',
    id: 'test-profile-id',
  };

  const mockCompetency: UltimateCompetency = {
    id: 'test-competency-id',
    title: 'Test Competency',
    description: 'A test competency for regression testing',
    standards: [],
  };

  it('should generate a valid lesson design without learning objectives error', () => {
    const design = createLessonDesign(mockProfile, mockCompetency);
    
    expect(design).toBeDefined();
    expect(design.competencyId).toBe('test-competency-id');
    expect(design.objectives).toHaveLength(1);
    expect(design.prerequisites).toHaveLength(0);
    expect(design.sequence).toContain('why_it_matters');
    expect(design.sequence).toContain('assessment');
    expect(design.instructorScript).toBe('');
    expect(design.storyboard).toHaveLength(0);
  });
});