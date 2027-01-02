import { describe, it, expect } from 'vitest';
import { compatibleVisualTask } from '../lib/ultimate-course-builder/instructional/reviewed-scene-evidence';

describe('compatibleVisualTask', () => {
  it('should return null when requirement contains negation keywords', () => {
    const result = compatibleVisualTask('Do not wash hair', 'Wash hair');
    expect(result).toBeNull();
  });

  it('should return null when action contains negation keywords', () => {
    const result = compatibleVisualTask('Wash hair', 'Do not wash hair');
    expect(result).toBeNull();
  });

  it('should return match when both requirement and action are free of negation', () => {
    const result = compatibleVisualTask('Wash hair', 'Wash hair');
    expect(result).toEqual({
      matchMethod: 'task-compatible',
      matchedTerms: ['shampoo'],
      requirementCoverage: 1,
    });
  });
});