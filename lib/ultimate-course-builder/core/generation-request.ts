import { assertCourseBuilderGenerationEnabled } from './generation-control';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getBlueprintById, getBlueprintByProgramSlug } from '@/lib/curriculum/blueprints';
import type { CredentialBlueprint } from '@/lib/curriculum/blueprints/types';
import { isVehicleTraining } from '@/lib/programs/catalog-tuition';
import { resolveCanonicalSlug } from '@/lib/programs/slug';
import { startCanonicalCourse } from './start-course';
import { validateSyllabusPlan, type SyllabusPlan } from '../authoring/syllabus-plan';
import { resolveCourseProgramSlug } from './course-program-identity';
import { isRegisteredProgramSlug } from '@/lib/apprenticeship/registered-program-contract';

export type GenerationRequest = {
  courseId?: string; programId?: string; programSlug?: string;
  title?: string; topic?: string; audience?: string; state?: string;
  blueprint?: CredentialBlueprint; blueprintId?: string; dryRun?: boolean;
  moduleCount?: number; lessonsPerModule?: number; buildScope?: 'lesson' | 'course';
};

export function blueprintSourcePlan(blueprint: CredentialBlueprint): SyllabusPlan {
  return {
    text: JSON.stringify(blueprint),
    modules: blueprint.modules.map(module => ({
      title: module.title,
      lessons: (module.lessons ?? []).map(lesson => ({
        title: lesson.title,
        objectives: lesson.learningObjectives?.length ? lesson.learningObjectives : [lesson.objective || lesson.title],
        content: lesson.content || '',
      })),
    })),
  };
}

/** Resolve existing identity before writing. This never replaces courses or learner records. */
export async function requestCanonicalGeneration(db: SupabaseClient, input: GenerationRequest, actorId: string) {
  await assertCourseBuilderGenerationEnabled(db, input.courseId);
  for (const count of [input.moduleCount, input.lessonsPerModule])
    if (count !== undefined && (!Number.isInteger(count) || count < 1 || count > 100))
      throw new Error('INVALID_REQUESTED_CURRICULUM_SIZE');
  let slug = resolveCanonicalSlug(input.programSlug || input.blueprint?.programSlug || '');
  let programId = input.programId;
  let programTitle: string | undefined;
  if (programId) {
    const program = await db.from('programs').select('id,slug,title').eq('id', programId).single();
    if (program.error || !program.data) throw program.error ?? new Error('PROGRAM_NOT_FOUND');
    slug = resolveCanonicalSlug(program.data.slug);
    programTitle = program.data.title;
  }
  let blueprint = input.blueprint;
  if (!blueprint && input.blueprintId) {
    blueprint = await getBlueprintById(input.blueprintId) ?? undefined;
    if (!blueprint) throw new Error('BLUEPRINT_NOT_FOUND');
  }
  if (!slug && blueprint) slug = resolveCanonicalSlug(blueprint.programSlug);
  if (!blueprint && slug && !input.courseId) blueprint = await getBlueprintByProgramSlug(slug) ?? undefined;
  if (blueprint && slug && resolveCanonicalSlug(blueprint.programSlug) !== slug)
    throw new Error('BLUEPRINT_PROGRAM_IDENTITY_MISMATCH');
  const lessonDraft = input.buildScope === 'lesson';
  if (lessonDraft && (!blueprint || input.courseId))
    throw new Error('SINGLE_LESSON_DRAFT_REQUIRES_BLUEPRINT_AND_SEPARATE_COURSE');
  // An older curriculum outline may carry a development slug. Resolve the
  // existing program before choosing a course, including slug-only requests.
  const trade = !lessonDraft && isVehicleTraining(slug);
  if (trade && !programId) {
    const owner = await db.from('programs').select('id,title').eq('slug', slug).single();
    if (owner.error || !owner.data?.id) throw owner.error ?? new Error('PROGRAM_NOT_FOUND');
    programId = owner.data.id;
    programTitle = owner.data.title;
  }
  if (trade && !blueprint) blueprint = await getBlueprintByProgramSlug(slug) ?? undefined;
  let syllabusPlan = blueprint ? blueprintSourcePlan(blueprint) : undefined;
  const registered = isRegisteredProgramSlug(slug);
  if (syllabusPlan && !registered && !lessonDraft && (input.moduleCount || input.lessonsPerModule)) {
    const modules = syllabusPlan.modules.slice(0, input.moduleCount ?? syllabusPlan.modules.length)
      .map(module => ({ ...module, lessons: module.lessons.slice(0, input.lessonsPerModule ?? module.lessons.length) }));
    syllabusPlan = { text: JSON.stringify(modules), modules };
  }
  if (lessonDraft && syllabusPlan) {
    const firstModule = syllabusPlan.modules[0];
    const firstLesson = firstModule?.lessons[0];
    if (!firstLesson) throw new Error('SOURCE_BLUEPRINT_INCOMPLETE');
    const draftTitle = input.title?.trim() || firstLesson.title;
    const draftKey = draftTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (!draftKey) throw new Error('COURSE_TITLE_REQUIRED');
    slug = `${slug}-${draftKey}-draft`;
    const modules = [{ title: firstModule.title, lessons: [{ ...firstLesson, title: draftTitle }] }];
    syllabusPlan = { text: JSON.stringify(modules), modules };
  }
  if (syllabusPlan && !validateSyllabusPlan(syllabusPlan)) throw new Error('SOURCE_BLUEPRINT_INCOMPLETE');
  if (!input.courseId && !slug) throw new Error('COURSE_ID_OR_PROGRAM_REQUIRED');
  let query = db.from('courses').select('id,title,slug,description,program_id,status');
  query = input.courseId ? query.eq('id', input.courseId) : trade ? query.eq('program_id', programId!) : query.eq('slug', slug);
  const existing = await query.maybeSingle();
  if (existing.error) throw existing.error;
  if (input.courseId && !existing.data) throw new Error('COURSE_NOT_FOUND');
  if (existing.data) {
    if (programId && existing.data.program_id && programId !== existing.data.program_id)
      throw new Error('COURSE_PROGRAM_IDENTITY_MISMATCH');
    slug = await resolveCourseProgramSlug(db, existing.data, slug);
    if (blueprint && !lessonDraft && resolveCanonicalSlug(blueprint.programSlug) !== slug)
      throw new Error('BLUEPRINT_PROGRAM_IDENTITY_MISMATCH');
  }
  if (!lessonDraft && !syllabusPlan && isVehicleTraining(slug)) {
    const authored = await getBlueprintByProgramSlug(slug);
    if (!authored) throw new Error('SOURCE_BLUEPRINT_INCOMPLETE');
    syllabusPlan = blueprintSourcePlan(authored);
    if (!validateSyllabusPlan(syllabusPlan)) throw new Error('SOURCE_BLUEPRINT_INCOMPLETE');
    programTitle = authored.title;
  }
  const title = input.title || (isVehicleTraining(slug) && programTitle) || existing.data?.title || programTitle || blueprint?.title || blueprint?.credentialTitle;
  if (!title?.trim()) throw new Error('COURSE_TITLE_REQUIRED');
  if (input.dryRun) return { ok: true, dryRun: true, courseId: existing.data?.id, courseSlug: slug,
    authority: 'ultimate-course-builder', videosQueued: 0 };
  let course = existing.data;
  if (!course) {
    const created = await db.from('courses').insert({
      slug, title, description: input.topic || '', program_id: lessonDraft ? null : programId || null,
      status: 'draft', is_active: true, created_by: actorId,
    }).select('id,title,slug,description,program_id,status').single();
    if (created.error?.code === '23505') {
      const concurrent = await db.from('courses').select('id,title,slug,description,program_id,status').eq('slug', slug).single();
      if (concurrent.error) throw concurrent.error;
      course = concurrent.data;
    } else {
      if (created.error) throw created.error;
      course = created.data;
    }
  }
  if (!course) throw new Error('COURSE_IDENTITY_NOT_PERSISTED');
  if (trade && course.program_id !== programId) throw new Error('COURSE_PROGRAM_IDENTITY_MISMATCH');
  const response = await startCanonicalCourse(db, {
    courseId: course.id, programSlug: slug || resolveCanonicalSlug(course.slug), title,
    topic: input.topic, audience: input.audience, state: input.state,
    ...(syllabusPlan ? { syllabusPlan } : {}),
  }, actorId);
  const result = await response.json();
  return { ...result, ok: response.ok && result.ok === true,
    courseId: course.id, courseSlug: course.slug, authority: 'ultimate-course-builder',
    videosQueued: 0, completionState: 'media_pending' as const,
    ...(!response.ok ? { errors: [String(result.error || 'CANONICAL_GENERATION_NOT_STARTED')] } : {}),
  };
}
