import { describe, expect, it } from 'vitest';
import { emptyResume, resumeHasContent } from '@/lib/career/resume-import';

/**
 * The dashboard's "A résumé is saved" claim must rest on content, not on
 * a stored row: an untouched builder save persists the empty template
 * (the Dec 7, 2026 Paul McIntosh report — an empty résumé the dashboard
 * described as saved).
 */
describe('resumeHasContent', () => {
  it('rejects missing and malformed data', () => {
    expect(resumeHasContent(null)).toBe(false);
    expect(resumeHasContent(undefined)).toBe(false);
    expect(resumeHasContent({})).toBe(false);
    expect(resumeHasContent('resume')).toBe(false);
    expect(resumeHasContent([])).toBe(false);
  });

  it('rejects the untouched empty template', () => {
    expect(resumeHasContent(emptyResume())).toBe(false);
  });

  it('rejects whitespace-only and empty-row content', () => {
    expect(
      resumeHasContent({
        ...emptyResume(),
        summary: '   ',
        skills: [' ', ''],
        work_experience: [
          {
            title: '',
            company: '',
            location: '',
            start_date: '',
            end_date: '',
            current: false,
            description: '',
          },
        ],
      }),
    ).toBe(false);
  });

  it('accepts any single real field', () => {
    expect(
      resumeHasContent({ ...emptyResume(), personal_info: { ...emptyResume().personal_info, email: 'a@b.co' } }),
    ).toBe(true);
    expect(resumeHasContent({ ...emptyResume(), summary: 'HVAC technician.' })).toBe(true);
    expect(resumeHasContent({ ...emptyResume(), skills: ['EPA 608'] })).toBe(true);
    expect(
      resumeHasContent({
        ...emptyResume(),
        education: [{ degree: 'HVAC certificate', school: '', graduation_date: '' }],
      }),
    ).toBe(true);
    expect(
      resumeHasContent({
        ...emptyResume(),
        certifications: [{ name: 'EPA Section 608 Universal', issuer: '', date: '' }],
      }),
    ).toBe(true);
  });
});
