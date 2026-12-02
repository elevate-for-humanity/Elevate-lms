import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProgramsTable } from '../../apps/admin/app/programs/programs-table';

const program = {
  id: 'program-one',
  slug: 'barber-apprenticeship',
  title: 'Barber',
  is_active: true,
  published: true,
  featured: false,
  created_at: '2026-01-01T00:00:00Z',
};
const lmsUrl = 'https://lms.example.test';
const publicSiteUrl = 'https://www.example.test';

describe('admin program curriculum navigation', () => {
  it('links to the published LMS course, not the program or draft course id', () => {
    const html = renderToStaticMarkup(
      <ProgramsTable programs={[program]} curriculumByProgram={{
        [program.id]: { moduleCount: 3, builderCourseId: 'draft-course', publishedCourseId: 'live-course' },
      }} curriculumUnavailable={false} lmsUrl={lmsUrl} publicSiteUrl={publicSiteUrl} />,
    );
    expect(html.match(/href="https:\/\/lms\.example\.test\/lms\/courses\/live-course"/g)).toHaveLength(1);
    expect(html).not.toContain('/lms/courses/draft-course');
    expect(html).not.toContain('/lms/courses/program-one');
  });

  it('uses the public program link when there is only a draft curriculum', () => {
    const html = renderToStaticMarkup(
      <ProgramsTable programs={[program]} curriculumByProgram={{
        [program.id]: { moduleCount: 1, builderCourseId: 'draft-course' },
      }} curriculumUnavailable={false} lmsUrl={lmsUrl} publicSiteUrl={publicSiteUrl} />,
    );
    expect(html).toContain('href="https://www.example.test/programs/barber-apprenticeship"');
    expect(html).not.toContain('/lms/courses/');
  });
});
