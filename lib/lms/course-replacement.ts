import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';

export type CourseReplacement = {
  id: string;
  title: string;
};

/**
 * A course is replaced when another published, active course records it in
 * metadata.replacesCourseId — the ICBP exam-preparation course records the
 * withdrawn Bookkeeping & QuickBooks course this way (production metadata,
 * verified Dec 14, 2026). The workbook and its activities hang off the
 * replacement course's lessons, so a learner who keeps working in the
 * replaced course finds lessons that demand activities she cannot reach.
 * Surfacing the replacement at the top of the replaced course's pages is
 * the in-LMS path from the old course to her actual workbook.
 *
 * Fail safe: any lookup problem returns null (no banner) rather than
 * breaking the course or lesson page — the replaced course renders
 * exactly as before.
 */
export function pickCourseReplacement(
  rows: Array<{ id: string; title: string }> | null | undefined,
  courseId: string,
): CourseReplacement | null {
  const row = (rows ?? []).find((candidate) => candidate.id !== courseId);
  if (!row) return null;
  return { id: row.id, title: row.title };
}

export async function loadCourseReplacement(
  db: SupabaseClient,
  courseId: string,
): Promise<CourseReplacement | null> {
  try {
    const { data, error } = await db
      .from('courses')
      .select('id,title')
      .eq('status', 'published')
      .eq('is_active', true)
      .contains('metadata', { replacesCourseId: courseId })
      .limit(5);
    if (error) return null;
    return pickCourseReplacement(
      data as Array<{ id: string; title: string }> | null,
      courseId,
    );
  } catch {
    return null;
  }
}
