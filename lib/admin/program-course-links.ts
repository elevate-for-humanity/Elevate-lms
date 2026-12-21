import type { SupabaseClient } from '@supabase/supabase-js';

export async function loadProgramCourseLinks(db: SupabaseClient, programId: string, options: { canonicalOnly?: boolean } = {}) {
  const { data: links, error } = await db.from('program_courses')
    .select('id,course_id,order_index,is_required').eq('program_id', programId).order('order_index');
  if (error) throw error;
  if (!links?.length) return [];

  const courseIds = links.map((link) => link.course_id);
  const fields = 'id,title,course_name,slug,status,duration_hours,category' as const;
  const canonical = await db.from('courses').select(`${fields},short_description`).in('id', courseIds);
  if (canonical.error) throw canonical.error;
  const byId = new Map((canonical.data ?? []).map((course) => [course.id, course]));
  const legacyIds = courseIds.filter((id) => !byId.has(id));
  // Staff must still be able to inspect and reconcile legacy records. The
  // learner player resolves IDs only against courses, never training_courses.
  if (legacyIds.length && !options.canonicalOnly) {
    const legacy = await db.from('training_courses').select(fields).in('id', legacyIds);
    if (legacy.error) throw legacy.error;
    for (const course of legacy.data ?? []) byId.set(course.id, { ...course, short_description: null });
  }
  return links.map(({ course_id, ...link }) => ({ ...link, course: byId.get(course_id) ?? null }));
}
