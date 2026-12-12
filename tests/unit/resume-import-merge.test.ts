import { describe, expect, it } from 'vitest';
import { mergeResume, parseResumeText } from '@/lib/career/resume-import';

const TEXT = `Jane Doe
jane@example.com
(317) 555-0100
Indianapolis, IN 46204
Summary
Hard worker ready for HVAC.
Skills
Brazing, EPA 608, Customer Service
Experience
HVAC Helper at Cool Air
- Assisted installs
Education
HVAC Certificate 2026
Certifications
EPA Section 608 Universal 2026`;

describe('resume import merge (Elizabeth 2026-12-12)', () => {
  it('parses contact, skills, experience, education, certifications', () => {
    const parsed = parseResumeText(TEXT);
    expect(parsed.personal_info?.email).toBe('jane@example.com');
    expect(parsed.skills).toContain('Brazing');
    expect(parsed.work_experience?.[0].title).toBe('HVAC Helper');
    expect(parsed.certifications?.[0].name).toContain('EPA');
  });
  it('adds onto existing resume without overwriting learner entries', () => {
    const { resume, added } = mergeResume(
      { personal_info: { full_name: 'Jane D.', email: '', phone: '', location: '' }, skills: ['Brazing'] },
      parseResumeText(TEXT),
    );
    expect(resume.personal_info.full_name).toBe('Jane D.');
    expect(resume.personal_info.email).toBe('jane@example.com');
    expect(resume.skills.filter((s) => s === 'Brazing')).toHaveLength(1);
    expect(added.skills).toBe(2);
  });
});
