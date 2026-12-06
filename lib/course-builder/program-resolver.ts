/**
 * Canonical program -> course resolver.
 *
 * `programs` owns program identity and `program_courses` owns the relationship
 * between programs and courses. Legacy `program_course_map`,
 * `program_course_links`, and hardcoded slug maps are not write authorities.
 */

import type { SupabaseClient } from '@/lib/supabase';
import { logger } from '@/lib/logger';

type ProgramRow = { id: string; slug: string | null };
type ProgramCourseRow = {
  id: string;
  program_id: string;
  course_id: string;
  created_at: string | null;
  order_index: number | null;
};

async function resolveProgramId(
  db: SupabaseClient,
  programSlug: string,
): Promise<{ id: string | null; error?: string }> {
  if (!programSlug) return { id: null };

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    programSlug,
  );
  if (isUuid) {
    const { data: byId } = await db
      .from('programs')
      .select('id')
      .eq('id', programSlug)
      .maybeSingle();
    if (byId?.id) return { id: byId.id };
  }

  const { data, error } = await db
    .from('programs')
    .select('id')
    .eq('slug', programSlug)
    .maybeSingle();

  if (error) return { id: null, error: error.message };
  if (data?.id) return { id: data.id };

  // Fallback to apprenticeship_programs
  const { data: apData } = await db
    .from('apprenticeship_programs')
    .select('id')
    .eq('slug', programSlug)
    .maybeSingle();

  return { id: apData?.id ?? null };
}

/** Resolve a program assignment on the LMS, including a mapped draft for verified preview. */
async function resolveAssignedCourse(
  db: SupabaseClient,
  programId: string,
  programSlug: string,
  audience: 'learner' | 'verified-preview',
): Promise<string | null> {
  const publishedCourses = () => db.from('courses')
    .select('id,course_lessons!inner(id)')
    .eq('is_active', true)
    .eq('status', 'published')
    .eq('course_lessons.is_published', true)
    .limit(1, { referencedTable: 'course_lessons' });

  // program_courses has no FK to courses. Rank mappings first, then discard
  // missing or ineligible targets before choosing the first match.
  const pageSize = 50;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await db.from('program_courses')
      .select('course_id')
      .eq('program_id', programId)
      .order('is_required', { ascending: false, nullsFirst: false })
      .order('order_index', { ascending: true, nullsFirst: false })
      .order('course_id')
      .range(start, start + pageSize - 1);
    if (error) {
      logger.warn('[program-resolver] learner mapping lookup unavailable; checking direct course', { programId });
      break;
    }
    const ids = (data ?? []).map(row => row.course_id).filter(Boolean);
    if (ids.length) {
      const courses = audience === 'verified-preview'
        ? await db.from('courses').select('id').in('id', ids)
          .or('status.eq.draft,and(status.eq.published,is_active.eq.true)')
        : await publishedCourses().in('id', ids);
      if (courses.error) {
        logger.warn('[program-resolver] learner mapped course lookup unavailable; checking direct course', { programId });
        break;
      }
      const available = new Set((courses.data ?? []).map(row => row.id));
      const first = ids.find(id => available.has(id));
      if (first) return first;
    }
    if ((data ?? []).length < pageSize) break;
  }

  const direct = await publishedCourses()
    .or(`program_id.eq.${programId},slug.eq.${programSlug}`)
    .order('created_at', { ascending: false })
    .order('id')
    .limit(1)
    .maybeSingle();
  if (direct.error) {
    logger.warn('[program-resolver] learner direct course lookup unavailable', { programId });
    return null;
  }
  return direct.data?.id ?? null;
}

export async function resolveCourseIdFromDb(
  db: SupabaseClient,
  programSlug: string,
  audience: 'catalog' | 'learner' | 'verified-preview' = 'catalog',
  assignedProgramId?: string | null,
): Promise<string | null> {
  const program = await resolveProgramId(db, audience !== 'catalog' && assignedProgramId ? assignedProgramId : programSlug);
  if (program.error) {
    logger.error('[program-resolver] failed to resolve program', undefined, {
      programSlug,
      error: program.error,
    });
    return null;
  }
  if (!program.id) return null;
  if (audience !== 'catalog') return resolveAssignedCourse(db, program.id, programSlug, audience);

  const { data, error } = await db
    .from('program_courses')
    .select('course_id, order_index, is_required')
    .eq('program_id', program.id)
    .order('is_required', { ascending: false })
    .order('order_index', { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    logger.error('[program-resolver] failed to resolve canonical course mapping', undefined, {
      programSlug,
      programId: program.id,
      error: error.message,
    });
    return null;
  }

  if (data?.course_id) {
    return data.course_id;
  }

  // Fallback: check direct program_id or slug association on courses table
  const { data: directCourse } = await db
    .from('courses')
    .select('id')
    .or(`program_id.eq.${program.id},slug.eq.${programSlug}`)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (directCourse?.id) {
    return directCourse.id;
  }

  // Fallback: check direct program_id or slug association on lms_courses view
  const { data: lmsCourse } = await db
    .from('lms_courses')
    .select('id')
    .or(`program_id.eq.${program.id},slug.eq.${programSlug}`)
    .limit(1)
    .maybeSingle();

  return lmsCourse?.id ?? null;
}

export async function listProgramCourseMappings(
  db: SupabaseClient,
): Promise<Array<{ program_slug: string; course_id: string; created_at: string }>> {
  const [{ data: programs, error: programError }, { data: mappings, error: mappingError }] =
    await Promise.all([
      db.from('programs').select('id, slug').not('slug', 'is', null),
      db
        .from('program_courses')
        .select('id, program_id, course_id, created_at, order_index')
        .order('program_id')
        .order('order_index'),
    ]);

  if (programError || mappingError) {
    const message = programError?.message ?? mappingError?.message ?? 'unknown database error';
    logger.error('[program-resolver] failed to list canonical mappings', undefined, {
      error: message,
    });
    return [];
  }

  const slugByProgramId = new Map(
    ((programs ?? []) as ProgramRow[])
      .filter((program) => Boolean(program.slug))
      .map((program) => [program.id, program.slug as string]),
  );

  return ((mappings ?? []) as ProgramCourseRow[])
    .map((mapping) => ({
      program_slug: slugByProgramId.get(mapping.program_id) ?? '',
      course_id: mapping.course_id,
      created_at: mapping.created_at ?? new Date(0).toISOString(),
    }))
    .filter((mapping) => Boolean(mapping.program_slug))
    .sort((a, b) => a.program_slug.localeCompare(b.program_slug));
}

export async function registerProgramCourse(
  db: SupabaseClient,
  programSlug: string,
  courseId: string,
): Promise<{ ok: boolean; error?: string }> {
  const program = await resolveProgramId(db, programSlug);
  if (program.error) return { ok: false, error: program.error };
  if (!program.id) return { ok: false, error: `Program not found: ${programSlug}` };

  const { error } = await db.from('program_courses').upsert(
    {
      program_id: program.id,
      course_id: courseId,
      is_required: true,
      order_index: 0,
    },
    { onConflict: 'program_id,course_id', ignoreDuplicates: true },
  );

  if (error) {
    logger.error('[program-resolver] failed to register canonical mapping', undefined, {
      programSlug,
      programId: program.id,
      courseId,
      error: error.message,
    });
    return { ok: false, error: error.message };
  }

  logger.info('[program-resolver] registered canonical program -> course mapping', {
    programSlug,
    programId: program.id,
    courseId,
  });
  return { ok: true };
}

/**
 * The historical endpoint identifies a relationship only by program slug.
 * Deleting all courses from a multi-course program would be destructive, so
 * deletion is permitted only when that program currently has exactly one link.
 */
export async function unregisterProgramCourse(
  db: SupabaseClient,
  programSlug: string,
): Promise<{ ok: boolean; error?: string }> {
  const program = await resolveProgramId(db, programSlug);
  if (program.error) return { ok: false, error: program.error };
  if (!program.id) return { ok: false, error: `Program not found: ${programSlug}` };

  const { data: mappings, error: readError } = await db
    .from('program_courses')
    .select('id')
    .eq('program_id', program.id)
    .limit(2);

  if (readError) return { ok: false, error: readError.message };
  if (!mappings?.length) return { ok: true };
  if (mappings.length > 1) {
    return {
      ok: false,
      error:
        'Program has multiple course mappings; specify a course before removing a relationship.',
    };
  }

  const { error } = await db.from('program_courses').delete().eq('id', mappings[0].id);
  if (error) {
    logger.error('[program-resolver] failed to remove canonical mapping', undefined, {
      programSlug,
      programId: program.id,
      error: error.message,
    });
    return { ok: false, error: error.message };
  }

  return { ok: true };
}
