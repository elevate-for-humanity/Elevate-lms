import 'server-only';
import type { SupabaseClient } from '@/lib/supabase';
import { HVAC_COURSE_ID, HVAC_WORKBOOK_SLUG, HVAC_RESPONSE_FIELDS } from './hvac-workbook-contract';
import content from './hvac-workbook-content.json';
import type { Workbook, WorkbookSection, WorkbookResponse } from './digital-workbooks';
import { requireAdminClient } from '@/lib/supabase/admin';
import { isGeneratedCourseAssessmentLesson } from '@/lib/ultimate-course-builder/release/course-assessment-lesson.mjs';
import { BOOKKEEPING_COURSE_ID, BOOKKEEPING_WORKBOOK_SLUG } from './bookkeeping-workbook-contract';
import {
  MANUFACTURING_COURSE_ID,
  MANUFACTURING_WORKBOOK_SLUG,
  MANUFACTURING_RESPONSE_FIELDS,
} from './manufacturing-workbook-contract';

export async function loadLessonWorkbook(
  db: SupabaseClient,
  courseId: string,
  lessonId: string,
  userId: string | undefined,
  preview = false,
) {
  const bookkeeping = courseId === BOOKKEEPING_COURSE_ID;
  const manufacturing = courseId === MANUFACTURING_COURSE_ID;
  const designated = courseId === HVAC_COURSE_ID || bookkeeping || manufacturing;
  if (!designated) {
    // Generic path (2026-12-12, CNA/CDL premium build): any course whose
    // workbook sections are linked by lesson_id gets the same embedded
    // answer UI and saving as the designated courses, instead of the
    // loader hardcoding three course ids. Prompts save through the same
    // digital_workbook_responses + can_edit_digital_workbook path; generic
    // workbooks never gate lesson completion (no hard blockers).
    const lesson = await db
      .from('course_lessons')
      .select('id')
      .eq('id', lessonId)
      .eq('course_id', courseId)
      .maybeSingle();
    if (lesson.error || !lesson.data) return null;
    const sections = await db
      .from('digital_workbook_sections')
      .select('id,workbook_id,section_number,title,unit,pdf_page,prompts,lesson_id')
      .eq('lesson_id', lessonId);
    if (sections.error) throw new Error('Matching workbook chapter could not be loaded.');
    if (!sections.data?.length) return null;
    const books = await db
      .from('digital_workbooks')
      .select('id,slug,title,program_id,cover_image,pdf_storage_path')
      .in('id', sections.data.map((section: any) => section.workbook_id))
      .eq('is_active', true);
    if (books.error) throw new Error('Matching workbook could not be loaded.');
    if (!books.data?.length) return null;
    let book = books.data[0];
    if (books.data.length > 1) {
      const course = await db
        .from('courses')
        .select('program_id')
        .eq('id', courseId)
        .maybeSingle();
      book =
        books.data.find((candidate: any) => candidate.program_id === course.data?.program_id) ||
        book;
    }
    const section = sections.data.find((candidate: any) => candidate.workbook_id === book.id);
    if (!section) return null;
    return finishLessonWorkbook(db, courseId, userId, preview, book, section, false);
  }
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
  const chapter = content.chapters.find((chapter) => chapter.lesson_id === lessonId);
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
    .eq('workbook_id', book.data.id)
    .eq('lesson_id', lessonId);
  if (chapter && !bookkeeping && !manufacturing)
    sectionQuery = sectionQuery.eq('id', chapter.section_id);
  const section = await sectionQuery.maybeSingle();
  if (section.error) throw new Error('Matching workbook chapter could not be loaded.');
  if (!section.data) {
    if (bookkeeping) return null;
    throw new Error('Matching workbook chapter could not be loaded.');
  }
  return finishLessonWorkbook(db, courseId, userId, preview, book.data, section.data, !bookkeeping);
}

async function finishLessonWorkbook(
  db: SupabaseClient,
  courseId: string,
  userId: string | undefined,
  preview: boolean,
  bookData: any,
  sectionData: any,
  requiredForCompletion: boolean,
) {
  const book = { data: bookData };
  const section = { data: sectionData };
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
  // Dec 7, 2026 (W3): this loader never returned a human account label,
  // so the workbook view fell back to "Licensed account: <raw UUID>" —
  // the D10 fix covered the standalone workbook loader but not this
  // lesson-embedded one. Resolve the learner's email for the label.
  let accountLabel = 'your Elevate account';
  if (userId) {
    const profile = await db
      .from('profiles')
      .select('email')
      .eq('id', userId)
      .maybeSingle();
    if (!profile.error && profile.data?.email) accountLabel = profile.data.email;
  }
  return {
    workbook: book.data as Workbook,
    section: { ...section.data, course_id: courseId } as WorkbookSection,
    response: response || undefined,
    accountId: userId || 'admin-preview',
    accountLabel,
    readOnly,
    requiredForCompletion,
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
  if (
    courseId !== HVAC_COURSE_ID ||
    !content.chapters.some((chapter) => chapter.lesson_id === lessonId)
  )
    return true;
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
