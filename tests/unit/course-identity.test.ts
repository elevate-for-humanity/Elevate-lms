import { describe, expect, it } from 'vitest';
import { findCourseIdentityIssues, type CourseCompletenessRow } from '@/lib/admin/course-completeness-report';
import { evaluateCourseCompleteness } from '@/lib/lms/course-completeness';

function row(overrides: Partial<CourseCompletenessRow>): CourseCompletenessRow {
  return {
    courseId: 'c1',
    title: 'Course',
    status: 'published',
    isPublished: true,
    programId: null,
    programTitle: null,
    enrollmentCount: 0,
    completeness: evaluateCourseCompleteness({ lessons: [], assignments: [] }),
    ...overrides,
  };
}

describe('course identity findings (X3)', () => {
  it('surfaces the Barber pair: two records on one program, one an orphan build', () => {
    const rows = [
      row({ courseId: '2c723bfa', title: 'Barbering — Level 1', programId: 'barber', programTitle: 'Barber Apprenticeship', enrollmentCount: 15 }),
      row({ courseId: 'build1', title: 'Prestige Barber Course', programId: 'barber', programTitle: 'Barber Apprenticeship', enrollmentCount: 0 }),
      row({ courseId: 'orphan1', title: 'Loose Build', programId: null }),
      row({ courseId: 'solo', title: 'Business & Entrepreneurship', programId: 'biz', programTitle: 'Business' }),
    ];
    const findings = findCourseIdentityIssues(rows);
    expect(findings.duplicatePrograms).toHaveLength(1);
    expect(findings.duplicatePrograms[0].courses.map((c) => c.courseId)).toEqual(['2c723bfa', 'build1']);
    expect(findings.orphanCourses.map((c) => c.courseId)).toEqual(['orphan1']);
  });
});
