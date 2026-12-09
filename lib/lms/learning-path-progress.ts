import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Learning-path progress, derived from real lesson completions.
 *
 * A learning path (learning_paths.programs jsonb) is a named bundle of
 * courses presented as one path with a single progress percentage. Entries
 * may pin an explicit `course_id` (preferred — exact) or reference a
 * `program_id`, in which case every course of that program counts toward
 * the path. Progress is the share of the path's published lessons the
 * learner has completed in lesson_progress. Nothing is stored on the path
 * itself; user_learning_paths rows are a start/sync record only.
 */

export interface LearningPathCourseProgress {
  courseId: string;
  totalLessons: number;
  completedLessons: number;
}

export interface LearningPathProgress {
  totalLessons: number;
  completedLessons: number;
  /** 0–100 with one decimal, matching user_learning_paths numeric precision. */
  progressPercentage: number;
  courses: LearningPathCourseProgress[];
}

interface PathProgramEntry {
  course_id?: unknown;
  program_id?: unknown;
}

function entryField(entry: unknown, field: 'course_id' | 'program_id'): string | null {
  if (!entry || typeof entry !== 'object') return null;
  const value = (entry as PathProgramEntry)[field];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Resolve the concrete course set for a path's `programs` jsonb. Explicit
 * course_id entries win per entry; program_id entries expand to all of the
 * program's courses. Synthetic/unknown ids simply resolve to nothing.
 */
export async function resolveLearningPathCourseIds(
  db: SupabaseClient,
  programs: unknown,
): Promise<string[]> {
  if (!Array.isArray(programs)) return [];
  const courseIds = new Set<string>();
  const programIds = new Set<string>();
  for (const entry of programs) {
    const courseId = entryField(entry, 'course_id');
    if (courseId) {
      courseIds.add(courseId);
      continue;
    }
    const programId = entryField(entry, 'program_id');
    if (programId) programIds.add(programId);
  }
  if (programIds.size > 0) {
    const { data, error } = await db
      .from('courses')
      .select('id')
      .in('program_id', [...programIds]);
    if (error) {
      throw new Error(`Failed to resolve learning path courses: ${error.message}`);
    }
    for (const row of data ?? []) courseIds.add(String((row as { id: unknown }).id));
  }
  return [...courseIds];
}

const LESSON_PAGE = 500;

export async function computeLearningPathProgress(
  db: SupabaseClient,
  userId: string,
  courseIds: string[],
): Promise<LearningPathProgress> {
  const empty: LearningPathProgress = {
    totalLessons: 0,
    completedLessons: 0,
    progressPercentage: 0,
    courses: courseIds.map((courseId) => ({ courseId, totalLessons: 0, completedLessons: 0 })),
  };
  if (courseIds.length === 0) return empty;

  const { data: lessons, error } = await db
    .from('course_lessons')
    .select('id, course_id')
    .in('course_id', courseIds)
    .eq('is_published', true);
  if (error) {
    throw new Error(`Failed to load learning path lessons: ${error.message}`);
  }
  const lessonRows = (lessons ?? []) as { id: string; course_id: string }[];
  if (lessonRows.length === 0) return empty;

  const completedLessonIds = new Set<string>();
  const lessonIds = lessonRows.map((lesson) => lesson.id);
  for (let offset = 0; offset < lessonIds.length; offset += LESSON_PAGE) {
    const chunk = lessonIds.slice(offset, offset + LESSON_PAGE);
    const { data: progress, error: progressError } = await db
      .from('lesson_progress')
      .select('lesson_id')
      .eq('user_id', userId)
      .in('lesson_id', chunk)
      .not('completed_at', 'is', null);
    if (progressError) {
      throw new Error(`Failed to load lesson progress: ${progressError.message}`);
    }
    for (const row of (progress ?? []) as { lesson_id: string }[]) {
      completedLessonIds.add(row.lesson_id);
    }
  }

  const perCourse = new Map<string, LearningPathCourseProgress>(
    courseIds.map((courseId) => [courseId, { courseId, totalLessons: 0, completedLessons: 0 }]),
  );
  for (const lesson of lessonRows) {
    const bucket = perCourse.get(lesson.course_id);
    if (!bucket) continue;
    bucket.totalLessons += 1;
    if (completedLessonIds.has(lesson.id)) bucket.completedLessons += 1;
  }

  const totalLessons = lessonRows.length;
  const completedLessons = completedLessonIds.size;
  return {
    totalLessons,
    completedLessons,
    progressPercentage:
      totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 1000) / 10 : 0,
    courses: [...perCourse.values()],
  };
}

export async function getLearningPathProgress(
  db: SupabaseClient,
  userId: string,
  programs: unknown,
): Promise<LearningPathProgress> {
  const courseIds = await resolveLearningPathCourseIds(db, programs);
  return computeLearningPathProgress(db, userId, courseIds);
}
