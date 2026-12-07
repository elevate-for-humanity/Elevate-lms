import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  evaluateCourseCompleteness,
  type CompletenessLesson,
  type CourseCompleteness,
} from '@/lib/lms/course-completeness';

export type CourseCompletenessRow = {
  courseId: string;
  title: string;
  status: string | null;
  isPublished: boolean;
  completeness: CourseCompleteness;
};

const PAGE = 500;

async function allRows<T>(
  run: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await run(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/**
 * Load every LMS course with its completeness evaluation (Dec 7, 2026,
 * C1). One paginated pass per table; the evaluation itself is the shared
 * pure function in lib/lms/course-completeness.ts so the report, the
 * publish gate, and any future surface can never disagree.
 */
export async function loadCourseCompletenessReport(
  db: SupabaseClient,
  courseId?: string,
): Promise<CourseCompletenessRow[]> {
  let coursesQuery = db
    .from('courses')
    .select('id,title,status,is_active')
    .order('title', { ascending: true });
  if (courseId) coursesQuery = coursesQuery.eq('id', courseId);
  const courses = await allRows<{ id: string; title: string; status: string | null; is_active: boolean | null }>(
    (from, to) => coursesQuery.range(from, to),
  );
  if (!courses.length) return [];

  const courseIds = courses.map((c) => c.id);
  const lessons: Array<CompletenessLesson & { course_id: string }> = [];
  const assignments: Array<{ id: string; course_id: string }> = [];
  for (let i = 0; i < courseIds.length; i += 100) {
    const slice = courseIds.slice(i, i + 100);
    const [lessonRows, assignmentRows] = await Promise.all([
      allRows<CompletenessLesson & { course_id: string }>((from, to) =>
        db
          .from('course_lessons')
          .select(
            'id,course_id,title,is_published,duration_minutes,lesson_type,quiz_questions,learning_objectives,passing_score',
          )
          .in('course_id', slice)
          .order('id')
          .range(from, to),
      ),
      allRows<{ id: string; course_id: string }>((from, to) =>
        db.from('assignments').select('id,course_id').in('course_id', slice).order('id').range(from, to),
      ),
    ]);
    lessons.push(...lessonRows);
    assignments.push(...assignmentRows);
  }

  return courses.map((course) => ({
    courseId: course.id,
    title: course.title,
    status: course.status,
    isPublished: course.status === 'published',
    completeness: evaluateCourseCompleteness({
      lessons: lessons.filter((l) => l.course_id === course.id),
      assignments: assignments.filter((a) => a.course_id === course.id),
    }),
  }));
}
