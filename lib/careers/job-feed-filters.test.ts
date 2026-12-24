import { describe, expect, it } from 'vitest';
import {
  classifyJobExperience, readEmployerExperience, readJobFeedFilters, takeMatchingJobPages,
} from './job-feed-filters';

describe('learner job feed filters', () => {
  it('accepts a city and state and rejects wildcards, duplicate inputs, and ZIP-only text', () => {
    expect(readJobFeedFilters({ location: '  Indianapolis,  IN ', experience: 'entry-level' }))
      .toEqual({ location: 'Indianapolis, IN', experience: 'entry-level' });
    expect(readJobFeedFilters({ location: 'Ind%*_', experience: '__proto__' }))
      .toEqual({ location: '', experience: undefined });
    expect(readJobFeedFilters({ location: '46204', experience: ['entry-level'] }))
      .toEqual({ location: '', experience: undefined });
  });

  it('separates explicitly stated experience and leaves unknowns alone', () => {
    expect(classifyJobExperience({ requirements: 'No prior experience required.' })).toBe('no-experience');
    expect(classifyJobExperience({ title: 'Entry-level HVAC helper' })).toBe('entry-level');
    expect(classifyJobExperience({ requirements: 'At least two years of HVAC experience.' })).toBe('experienced');
    expect(classifyJobExperience({ title: 'HVAC technician', description: 'We offer training.' })).toBe('unspecified');
    expect(classifyJobExperience({ title: 'Senior living cook' })).toBe('unspecified');
    expect(classifyJobExperience({ description: '1 year of experience preferred.' })).toBe('unspecified');
    expect(classifyJobExperience({ description: 'No experience required. At least 2 years of experience.' })).toBe('unspecified');
    expect(classifyJobExperience({ experience_level: 'entry-level', title: 'HVAC helper' })).toBe('entry-level');
  });

  it('matches beyond the first page before imposing the result cap', async () => {
    const rows = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const offsets: number[] = [];
    const read = async (offset: number, size: number) => {
      offsets.push(offset);
      return rows.slice(offset, offset + size);
    };
    await expect(takeMatchingJobPages(read, (row) => row > 4, 2, 3)).resolves.toEqual([5, 6]);
    expect(offsets).toEqual([0, 3, 6]);
    await expect(takeMatchingJobPages(read, (row) => row > 11, 2, 3)).resolves.toEqual([]);
  });

  it('accepts only supported employer experience options or a blank selection', () => {
    expect(readEmployerExperience('no-experience')).toBe('no-experience');
    expect(readEmployerExperience('entry-level')).toBe('entry-level');
    expect(readEmployerExperience('experienced')).toBe('experienced');
    expect(readEmployerExperience('')).toBeNull();
    expect(readEmployerExperience(null)).toBeNull();
    expect(() => readEmployerExperience('unspecified')).toThrow('Select a valid experience level.');
    expect(() => readEmployerExperience(new File(['x'], 'x.txt'))).toThrow('Select a valid experience level.');
  });
});
