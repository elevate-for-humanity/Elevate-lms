import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyProgramDelivery,
  type DeliveryProgram,
  type DeliveryCourse,
  type DeliveryCourseLink,
  type ProgramDeliveryInventoryRow,
} from '@/lib/lms/program-delivery-inventory';
import {
  evaluateProgramExperience,
  type ExperienceLesson,
  type ExperienceAssignment,
  type ProgramExperienceCoverage,
} from '@/lib/lms/program-experience-coverage';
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
  programId: string | null;
  programTitle: string | null;
  enrollmentCount: number;
  completeness: CourseCompleteness;
  learningExperience?: ProgramExperienceCoverage;
};

/**
 * Course-identity findings (Dec 7, 2026, X3): programs carrying more
 * than one course record, and courses with no program link at all.
 * These are surfaced, never silently merged — which record students are
 * pointed at is an owner decision backed by the enrollment counts.
 */
export type CourseIdentityFindings = {
  duplicatePrograms: Array<{
    programId: string;
    programTitle: string | null;
    courses: CourseCompletenessRow[];
  }>;
  orphanCourses: CourseCompletenessRow[];
};

export function findCourseIdentityIssues(rows: CourseCompletenessRow[]): CourseIdentityFindings {
  const byProgram = new Map<string, CourseCompletenessRow[]>();
  const orphanCourses: CourseCompletenessRow[] = [];
  for (const row of rows) {
    if (!row.programId) {
      orphanCourses.push(row);
      continue;
    }
    const list = byProgram.get(row.programId) ?? [];
    list.push(row);
    byProgram.set(row.programId, list);
  }
  const duplicatePrograms = [...byProgram.entries()]
    .filter(([, courses]) => courses.length > 1)
    .map(([programId, courses]) => ({
      programId,
      programTitle: courses[0]?.programTitle ?? null,
      courses,
    }));
  return { duplicatePrograms, orphanCourses };
}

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
    .select('id,title,status,is_active,program_id')
    .order('title', { ascending: true })
    .order('id', { ascending: true });
  if (courseId) coursesQuery = coursesQuery.eq('id', courseId);
  const courses = await allRows<{
    id: string;
    title: string;
    status: string | null;
    is_active: boolean | null;
    program_id: string | null;
  }>((from, to) => coursesQuery.range(from, to));
  if (!courses.length) return [];

  const programIds = [...new Set(courses.map((c) => c.program_id).filter(Boolean))] as string[];
  const programTitles = new Map<string, string>();
  if (programIds.length) {
    const programs = await allRows<{ id: string; title: string }>((from, to) =>
      db.from('programs').select('id,title').in('id', programIds).order('id').range(from, to),
    );
    for (const program of programs ?? []) programTitles.set(program.id, program.title);
  }
  const enrollmentCounts = new Map<string, number>();
  {
    const rows = await allRows<{ course_id: string }>((from, to) =>
      db.from('course_enrollments').select('course_id').order('id').range(from, to),
    );
    for (const row of rows) {
      enrollmentCounts.set(row.course_id, (enrollmentCounts.get(row.course_id) ?? 0) + 1);
    }
  }

  const courseIds = courses.map((c) => c.id);
  const lessons: Array<CompletenessLesson & ExperienceLesson & { course_id: string }> = [];
  const assignments: Array<ExperienceAssignment & { course_id: string }> = [];
  const workbookSections: Array<{ id: string; lesson_id: string | null }> = [];
  for (let i = 0; i < courseIds.length; i += 100) {
    const slice = courseIds.slice(i, i + 100);
    const [lessonRows, assignmentRows] = await Promise.all([
      allRows<CompletenessLesson & ExperienceLesson & { course_id: string }>((from, to) =>
        db
          .from('course_lessons')
          .select(
            'id,course_id,title,is_published,duration_minutes,lesson_type,quiz_questions,learning_objectives,passing_score,content_json',
          )
          .in('course_id', slice)
          .order('id')
          .range(from, to),
      ),
      allRows<ExperienceAssignment & { course_id: string }>((from, to) =>
        db
          .from('assignments')
          .select('id,course_id,lesson_id,title,instructions,description')
          .in('course_id', slice)
          .order('id')
          .range(from, to),
      ),
    ]);
    lessons.push(...lessonRows);
    assignments.push(...assignmentRows);
    const lessonIds = lessonRows.map((lesson) => lesson.id);
    for (let j = 0; j < lessonIds.length; j += 100) {
      const sectionRows = await allRows<{ id: string; lesson_id: string | null }>((from, to) =>
        db
          .from('digital_workbook_sections')
          .select('id,lesson_id')
          .in('lesson_id', lessonIds.slice(j, j + 100))
          .order('id')
          .range(from, to),
      );
      workbookSections.push(...sectionRows);
    }
  }

  return courses.map((course) => ({
    courseId: course.id,
    title: course.title,
    status: course.status,
    isPublished: course.status === 'published',
    programId: course.program_id,
    programTitle: course.program_id ? (programTitles.get(course.program_id) ?? null) : null,
    enrollmentCount: enrollmentCounts.get(course.id) ?? 0,
    learningExperience: evaluateProgramExperience({
      lessons: lessons.filter((l) => l.course_id === course.id),
      assignments: assignments.filter((a) => a.course_id === course.id),
      workbookSections: workbookSections.filter((section) =>
        lessons.some((lesson) => lesson.course_id === course.id && lesson.id === section.lesson_id),
      ),
    }),
    completeness: evaluateCourseCompleteness({
      lessons: lessons.filter((l) => l.course_id === course.id),
      assignments: assignments.filter((a) => a.course_id === course.id),
    }),
  }));
}

/** Include active catalog programs even when there is no linked course row. */
export async function loadProgramDeliveryInventory(
  db: SupabaseClient,
): Promise<ProgramDeliveryInventoryRow[]> {
  const [programs, courses, links] = await Promise.all([
    allRows<DeliveryProgram>((from, to) =>
      db
        .from('programs')
        .select('id,title,slug,status,is_active,archived_at,has_lms_course,delivery_model')
        .eq('is_active', true)
        .is('archived_at', null)
        .order('title')
        .order('id')
        .range(from, to),
    ),
    allRows<DeliveryCourse>((from, to) =>
      db
        .from('courses')
        .select('id,program_id,is_active,status')
        .eq('is_active', true)
        .order('id')
        .range(from, to),
    ),
    allRows<DeliveryCourseLink>((from, to) =>
      db.from('program_courses').select('id,program_id,course_id').order('id').range(from, to),
    ),
  ]);
  return classifyProgramDelivery(programs, courses, links);
}
