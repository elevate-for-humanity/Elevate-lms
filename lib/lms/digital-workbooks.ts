import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { getInstructorCurriculumLicenseStatus } from '@/lib/legal/instructorCurriculumLicense';
import {
  HVAC_COURSE_ID,
  HVAC_WORKBOOK_SLUG,
  findHvacChapterByLessonId,
  findHvacChapterForLesson,
  type HvacLessonIdentity,
} from '@/lib/lms/hvac-workbook-contract';

export type Workbook = {
  id: string;
  slug: string;
  title: string;
  program_id: string;
  cover_image: string;
  // The stored illustrated book itself. Sections carry prompts + a pdf_page
  // mapping into this document; the viewer must render its pages, never a
  // prompts-only skeleton (REAL, NOT SKELETON rule, 2026-11-26).
  pdf_storage_path?: string | null;
};
export type WorkbookSection = {
  id: string;
  workbook_id: string;
  section_number: number;
  title: string;
  unit: string;
  pdf_page: number;
  prompts: string[];
  lesson_id: string | null;
  course_id?: string | null;
};
export type WorkbookResponse = {
  section_id: string;
  answers: Record<string, string>;
  reviewed: boolean;
  version: number;
  updated_at: string;
};

/** Session-scoped client: RLS is the authority for enrollment and lesson pacing. */
export async function loadMyDigitalWorkbooks() {
  const db = await createClient();
  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser();
  const admin = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(admin, user?.id);
  if ((!user || authError) && !subject.previewing)
    return { user: null, workbooks: [] as Workbook[], previewing: false };
  let reader = db;
  let programIds: string[] = [];
  if (subject.previewing) {
    const result = await admin
      .from('program_enrollments')
      .select('program_id')
      .or(`user_id.eq.${subject.userId},student_id.eq.${subject.userId}`)
      .in('status', ['active', 'enrolled', 'in_progress', 'confirmed', 'completed'])
      .is('revoked_at', null);
    if (result.error) throw new Error('Workbook enrollment could not be verified.');
    programIds = [
      ...new Set((result.data || []).map((row) => row.program_id).filter(Boolean)),
    ] as string[];
    const teaching = await admin.from('instructor_assignments').select('course_id')
      .eq('instructor_id', subject.userId).eq('active', true);
    if (teaching.error) throw new Error('Workbook teaching access could not be verified.');
    const teachingIds = (teaching.data ?? []).map(row => row.course_id).filter(Boolean);
    if (teachingIds.length) {
      const courses = await admin.from('courses').select('id,program_id')
        .in('id', teachingIds).eq('is_active', true).eq('status', 'published');
      if (courses.error) throw new Error('Workbook teaching programs could not be verified.');
      let teachingPrograms = (courses.data ?? [])
        .map((row) => ({ courseId: String(row.id), programId: row.program_id }))
        .filter((row) => row.programId);
      // Proprietary-curriculum gate: teaching the HVAC course also requires
      // the current instructor IP license. Without it, the HVAC program is
      // excluded from the teaching workbook set; other teaching programs pass
      // through unchanged. (Assignment itself is already proven above.)
      const hvacTeaching = teachingPrograms.filter((row) => row.courseId === HVAC_COURSE_ID);
      if (hvacTeaching.length) {
        const licenseStatus = await getInstructorCurriculumLicenseStatus(admin, subject.userId);
        if (!licenseStatus.authorized) {
          const hvacProgramIds = new Set(hvacTeaching.map((row) => row.programId));
          teachingPrograms = teachingPrograms.filter((row) => !hvacProgramIds.has(row.programId));
        }
      }
      programIds = [...new Set([...programIds, ...teachingPrograms.map((row) => row.programId)])];
    }
    if (!programIds.length)
      return { user: { id: subject.userId }, workbooks: [] as Workbook[], previewing: true };
    reader = admin;
  }
  if (!subject.previewing && user) {
    // Regular learners see only their own programs' workbooks. Previously
    // the enrolled-program filter applied to previews only, so every learner
    // saw every active workbook in the system. Learners with no program
    // enrollment (for example a store buyer) keep the unfiltered list, and
    // a failed enrollment read falls back to it rather than breaking the
    // dashboard or workbook pages.
    const enrollments = await db
      .from('program_enrollments')
      .select('program_id')
      .eq('user_id', user.id)
      .in('status', ['active', 'enrolled', 'in_progress', 'confirmed', 'completed'])
      .is('revoked_at', null);
    if (!enrollments.error) {
      programIds = [
        ...new Set((enrollments.data ?? []).map((row) => row.program_id).filter(Boolean)),
      ] as string[];
    }
  }
  let query = reader
    .from('digital_workbooks')
    .select('id,slug,title,program_id,cover_image,pdf_storage_path')
    .eq('is_active', true);
  if (programIds.length) query = query.in('program_id', programIds);
  const { data, error } = await query.order('title');
  if (error) throw new Error('Your workbooks could not be loaded. Please try again.');
  return {
    user: subject.previewing ? { id: subject.userId } : user,
    workbooks: (data ?? []) as Workbook[],
    previewing: subject.previewing,
  };
}

export async function loadMyDigitalWorkbook(slug: string) {
  const { user, workbooks, previewing } = await loadMyDigitalWorkbooks();
  const workbook = workbooks.find((book) => book.slug === slug);
  if (!user || !workbook) return null;
  const db = previewing ? await requireAdminClient() : await createClient();
  const { data: sections, error } = await db
    .from('digital_workbook_sections')
    .select('id,workbook_id,section_number,title,unit,pdf_page,prompts,lesson_id')
    .eq('workbook_id', workbook.id)
    .order('section_number');
  if (error) throw new Error('Workbook sections could not be loaded. Please try again.');
  let typedSections = (sections ?? []) as WorkbookSection[];
  // HVAC workbook sections carry the canonical chapter lesson_id UUIDs,
  // which were never written to live course_lessons rows, so the direct
  // id lookup below matches nothing and course_id stays null (hiding the
  // "Back to lesson" link and breaking the TheoryTimeclock gate). Resolve
  // those sections to their live lesson rows first, via the same
  // title/slug resolver the simulation join uses, so the preview filter
  // and the link/timeclock gates see real lessons. Sections that do not
  // resolve keep their chapter lesson_id and stay unresolved, as before.
  if (workbook.slug === HVAC_WORKBOOK_SLUG) {
    const linked = typedSections.filter((section) => section.lesson_id);
    if (linked.length) {
      const chapterTitles = [
        ...new Set(
          linked
            .map((section) => findHvacChapterByLessonId(section.lesson_id as string)?.title)
            .filter(Boolean) as string[],
        ),
      ];
      type LiveLessonRow = { id: string; course_id: string; title?: string | null; slug?: string | null };
      const bySlug = await db
        .from('course_lessons')
        .select('id,course_id,title,slug')
        .like('slug', 'hvac-consolidated-v1-%');
      if (bySlug.error) throw new Error('Workbook theory links could not be loaded.');
      const rows = [...((bySlug.data ?? []) as LiveLessonRow[])];
      if (chapterTitles.length) {
        const byTitle = await db
          .from('course_lessons')
          .select('id,course_id,title,slug')
          .in('title', chapterTitles);
        if (byTitle.error) throw new Error('Workbook theory links could not be loaded.');
        rows.push(...((byTitle.data ?? []) as LiveLessonRow[]));
      }
      const liveByChapterLessonId = new Map<string, { id: string; course_id: string }>();
      for (const row of rows) {
        const chapter = findHvacChapterForLesson(row as HvacLessonIdentity);
        if (chapter && !liveByChapterLessonId.has(chapter.lesson_id)) {
          liveByChapterLessonId.set(chapter.lesson_id, { id: row.id, course_id: row.course_id });
        }
      }
      typedSections = typedSections.map((section) => {
        if (!section.lesson_id) return section;
        const live = liveByChapterLessonId.get(section.lesson_id);
        if (!live) return section;
        return { ...section, lesson_id: live.id, course_id: live.course_id };
      });
    }
  }
  // Administrator previews may inspect the assigned workbook, including future sections.
  // Learner reads use workbook RLS; study-window restrictions belong to video/time credit.
  if (previewing) {
    const linked = typedSections.map((section) => section.lesson_id).filter(Boolean) as string[];
    if (linked.length) {
      const published = await db.from('course_lessons').select('id')
        .in('id', linked).eq('is_published', true).eq('status', 'published');
      if (published.error) throw new Error('Workbook publication could not be verified.');
      const publishedIds = new Set((published.data || []).map((lesson) => lesson.id));
      typedSections = typedSections.filter((section) => !section.lesson_id || publishedIds.has(section.lesson_id));
    }
  }
  const lessonIds = typedSections.map((section) => section.lesson_id).filter(Boolean) as string[];
  if (lessonIds.length) {
    const lessons = await db.from('course_lessons').select('id,course_id').in('id', lessonIds);
    if (lessons.error) throw new Error('Workbook theory links could not be loaded.');
    const courses = new Map((lessons.data || []).map((lesson) => [lesson.id, lesson.course_id]));
    typedSections = typedSections.map((section) => ({
      ...section,
      course_id: section.lesson_id ? courses.get(section.lesson_id) || null : null,
    }));
  }
  const ids = typedSections.map((section) => section.id);
  let responses: WorkbookResponse[] = [];
  if (ids.length) {
    const result = await db
      .from('digital_workbook_responses')
      .select('section_id,answers,reviewed,version,updated_at')
      .eq('user_id', user.id)
      .in('section_id', ids);
    if (result.error) throw new Error('Saved answers could not be loaded. Please try again.');
    responses = (result.data ?? []) as WorkbookResponse[];
  }
  // The database checks enrollment or this buyer's paid workbook entitlement.
  const access = previewing
    ? { data: false, error: null }
    : await db.rpc('can_edit_digital_workbook', { p_workbook_id: workbook.id });
  if (access.error) throw new Error('Workbook access could not be verified.');
  // Hand the viewer a short-lived signed URL for the real book so its pages
  // render in place beside the section prompts. Fail safe: no URL simply
  // leaves the curated-visual presentation in place.
  let pdfUrl: string | null = null;
  if (workbook.pdf_storage_path) {
    const admin = await requireAdminClient();
    const signed = await admin.storage
      .from('documents')
      .createSignedUrl(workbook.pdf_storage_path, 60 * 60);
    if (!signed.error) pdfUrl = signed.data?.signedUrl ?? null;
  }
  return {
    workbook,
    sections: typedSections,
    responses,
    readOnly: access.data !== true,
    accountId: user.id,
    pdfUrl,
  };
}
