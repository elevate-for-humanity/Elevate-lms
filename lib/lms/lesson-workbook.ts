import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';
import {
  HVAC_WORKBOOK_SLUG,
  HVAC_RESPONSE_FIELDS,
  findHvacChapterForLesson,
} from './hvac-workbook-contract';
import type { HvacWorkbookChapter } from './hvac-workbook-contract';
import type { Workbook, WorkbookSection, WorkbookResponse } from './digital-workbooks';
import { requireAdminClient } from '@/lib/supabase/admin';
import { isGeneratedCourseAssessmentLesson } from '@/lib/ultimate-course-builder/release/course-assessment-lesson.mjs';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG } from './bookkeeping-workbook-contract';
import {
  MANUFACTURING_COURSE_ID,
  MANUFACTURING_WORKBOOK_SLUG,
  MANUFACTURING_RESPONSE_FIELDS,
} from './manufacturing-workbook-contract';

/**
 * Resolve a live lesson row to its HVAC workbook chapter. Tries the canonical
 * lesson_id UUID first (seeded/QA rows carry it), then the live row's title
 * and slug — live lesson rows were never written with the chapter UUIDs, so
 * matching on the id alone silently matches nothing.
 */
async function resolveHvacChapter(
  db: SupabaseClient,
  lessonId: string,
): Promise<HvacWorkbookChapter | undefined> {
  const byId = findHvacChapterForLesson({ id: lessonId });
  if (byId) return byId;
  const { data: lesson, error } = await db
    .from('course_lessons')
    .select('id,title,slug')
    .eq('id', lessonId)
    .maybeSingle();
  if (error || !lesson) return undefined;
  return findHvacChapterForLesson({
    id: String((lesson as { id: string }).id),
    title: (lesson as { title?: string | null }).title ?? null,
    slug: (lesson as { slug?: string | null }).slug ?? null,
  });
}

export async function loadLessonWorkbook(
  db: SupabaseClient,
  courseId: string,
  lessonId: string,
  userId: string | undefined,
  preview = false,
) {
  const bookkeeping = courseId === BOOKKEEPING_COURSE_ID;
  const manufacturing = courseId === MANUFACTURING_COURSE_ID;
  if (manufacturing) {
    // The builder appends one cumulative exam after authored workbook lessons.
    // Read only its canonical identity, never assessment questions or answers.
    // Both rendering and completion use this loader so the same rule applies.
    const lesson = await db
      .from('course_lessons')
      .select('slug,lesson_type,is_required')
      .eq('id', lessonId)
      .eq('course_id', courseId)
      .maybeSingle();
    if (lesson.error || !lesson.data) throw new Error('Workbook lesson requirement could not be verified.');
    if (isGeneratedCourseAssessmentLesson(lesson.data)) return null;
  }
  // The chapter itself is the HVAC signal: a chapter resolves only for HVAC
  // lessons (by canonical id, live title, or consolidated slug). Practice
  // exams and other courses have no chapter. No hardcoded course id is
  // needed here — the published HVAC course may live under a different id.
  const chapter =
    bookkeeping || manufacturing ? undefined : await resolveHvacChapter(db, lessonId);
  if (!bookkeeping && !manufacturing && !chapter) return null; // Separate HVAC practice exams have no writing chapter.
  const book = await db
    .from('digital_workbooks')
    .select('id,slug,title,program_id,cover_image,pdf_storage_path')
    .eq(
      'slug',
      manufacturing
        ? MANUFACTURING_WORKBOOK_SLUG
        : bookkeeping
          ? BOOKKEEPING_WORKBOOK_SLUG
          : HVAC_WORKBOOK_SLUG,
    )
    .eq('is_active', true)
    .maybeSingle();
  if (book.error || !book.data) throw new Error('Matching workbook could not be loaded.');
  let sectionQuery = db
    .from('digital_workbook_sections')
    .select('id,workbook_id,section_number,title,unit,pdf_page,prompts,lesson_id')
    .eq('workbook_id', book.data.id);
  if (chapter && !bookkeeping && !manufacturing) {
    // The stored section's lesson_id is the canonical chapter UUID, which
    // live lesson rows never carry — match the section by its id instead of
    // by the live lesson id, or the section is never found.
    sectionQuery = sectionQuery.eq('id', chapter.section_id);
  } else {
    sectionQuery = sectionQuery.eq('lesson_id', lessonId);
  }
  const section = await sectionQuery.maybeSingle();
  if (section.error) throw new Error('Matching workbook chapter could not be loaded.');
  if (!section.data) {
    if (bookkeeping) return null;
    throw new Error('Matching workbook chapter could not be loaded.');
  }
  let response: WorkbookResponse | undefined;
  let readOnly = true;
  if (!preview && userId) {
    const saved = await db
      .from('digital_workbook_responses')
      .select('section_id,answers,reviewed,version,updated_at')
      .eq('user_id', userId)
      .eq('section_id', section.data.id)
      .maybeSingle();
    if (saved.error) throw new Error('Saved workbook answers could not be loaded.');
    response = saved.data as WorkbookResponse | undefined;
    const access = await db.rpc('can_edit_digital_workbook', { p_workbook_id: book.data.id });
    if (access.error) throw new Error('Workbook access could not be verified.');
    readOnly = access.data !== true;
  }
  // Same REAL-book rule as the standalone workbook view: if the stored
  // illustrated book exists, its page renders inside the lesson too.
  let pdfUrl: string | null = null;
  const pdfPath = (book.data as { pdf_storage_path?: string | null }).pdf_storage_path;
  if (pdfPath) {
    const admin = await requireAdminClient();
    const signed = await admin.storage.from('documents').createSignedUrl(pdfPath, 60 * 60);
    if (!signed.error) pdfUrl = signed.data?.signedUrl ?? null;
  }
  return {
    workbook: book.data as Workbook,
    section: { ...section.data, course_id: courseId } as WorkbookSection,
    response: response || undefined,
    accountId: userId || 'admin-preview',
    readOnly,
    requiredForCompletion: !bookkeeping,
    pdfUrl,
  };
}

export async function hasRequiredLessonWorkbook(
  db: SupabaseClient,
  courseId: string,
  lessonId: string,
  userId: string,
) {
  if (courseId === MANUFACTURING_COURSE_ID) {
    const workbook = await loadLessonWorkbook(db, courseId, lessonId, userId);
    if (!workbook) return true; // Only the canonical generated cumulative exam is exempt.
    const response = workbook.response;
    return (
      response?.reviewed === true &&
      MANUFACTURING_RESPONSE_FIELDS.every(
        (key) =>
          typeof response.answers?.[key] === 'string' && response.answers[key].trim().length >= 10,
      )
    );
  }
  // A chapter resolves only for HVAC lessons (by canonical id, live title, or
  // consolidated slug). Practice exams and other courses have no chapter and
  // carry no writing gate.
  if (!(await resolveHvacChapter(db, lessonId))) return true;
  const workbook = await loadLessonWorkbook(db, courseId, lessonId, userId);
  const response = workbook?.response;
  return (
    response?.reviewed === true &&
    HVAC_RESPONSE_FIELDS.every(
      (key) =>
        typeof response.answers?.[key] === 'string' && response.answers[key].trim().length >= 10,
    )
  );
}
