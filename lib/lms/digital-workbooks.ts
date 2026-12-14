import 'server-only';
import { cache } from 'react';
import { throwIfAuthVerificationUnavailable } from '@/lib/supabase/auth-errors';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { staffCoursePreviewProgramIds } from '@/lib/lms/workbook-staff-preview';
import { getInstructorCurriculumLicenseStatus } from '@/lib/legal/instructorCurriculumLicense';
import { HVAC_COURSE_ID } from '@/lib/lms/hvac-workbook-contract';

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
  lesson_published?: boolean;
};
export type WorkbookResponse = {
  section_id: string;
  answers: Record<string, string>;
  reviewed: boolean;
  version: number;
  updated_at: string;
};

/** Session-scoped client: RLS is the authority for enrollment and lesson pacing. */
export const loadMyDigitalWorkbooks = cache(async function loadMyDigitalWorkbooks() {
  const db = await createClient();
  // Shared session resolution: an expired access token with a valid
  // refresh token still identifies the viewer. Both channels are
  // preserved — throwIfAuthVerificationUnavailable below reads the
  // error channel exactly as it did for the bare getUser call.
  const verified = await getVerifiedUser(db);
  const user = verified.user;
  const authError = verified.error;
  const admin = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(admin, user?.id);
  if (!subject.previewing) throwIfAuthVerificationUnavailable(authError);
  if ((!user || authError) && !subject.previewing)
    return {
      user: null,
      workbooks: [] as Workbook[],
      previewing: false,
      staffPreviewProgramIds: [] as string[],
    };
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
      return {
        user: { id: subject.userId },
        workbooks: [] as Workbook[],
        previewing: true,
        staffPreviewProgramIds: [] as string[],
      };
    reader = admin;
  }
  let query = reader
    .from('digital_workbooks')
    .select('id,slug,title,program_id,cover_image,pdf_storage_path')
    .eq('is_active', true);
  if (subject.previewing) query = query.in('program_id', programIds);
  const { data, error } = await query.order('title');
  if (error) throw new Error('Your workbooks could not be loaded. Please try again.');
  let workbooks = (data ?? []) as Workbook[];
  // A signed course preview is a staff member's read-only window into one
  // course. Its program's workbooks join the list through the admin
  // (read-only) reader: the learner list query runs under the viewer's
  // own RLS, which can deny a preview the signed handoff has authorized.
  // Detection failure must never break the ordinary list, so a failed
  // preview lookup simply leaves the learner path in charge.
  let staffPreviewProgramIds: string[] = [];
  if (!subject.previewing && user) {
    try {
      staffPreviewProgramIds = await staffCoursePreviewProgramIds(admin, user.id);
    } catch {
      staffPreviewProgramIds = [];
    }
  }
  if (staffPreviewProgramIds.length) {
    const extra = await admin
      .from('digital_workbooks')
      .select('id,slug,title,program_id,cover_image,pdf_storage_path')
      .eq('is_active', true)
      .in('program_id', staffPreviewProgramIds)
      .order('title');
    if (extra.error) throw new Error('Your workbooks could not be loaded. Please try again.');
    const seen = new Set(workbooks.map((book) => book.id));
    workbooks = [
      ...workbooks,
      ...((extra.data ?? []) as Workbook[]).filter((book) => !seen.has(book.id)),
    ];
  }
  return {
    user: subject.previewing ? { id: subject.userId } : user,
    workbooks,
    previewing: subject.previewing,
    staffPreviewProgramIds,
  };
});

export async function loadMyDigitalWorkbook(slug: string) {
  const { user, workbooks, previewing, staffPreviewProgramIds } = await loadMyDigitalWorkbooks();
  if (!user) return { status: 'signed-out' } as const;
  const workbook = workbooks.find((book) => book.slug === slug);
  if (!workbook) return { status: 'not-found' } as const;
  // A signed course preview covering this workbook's program is a
  // read-only staff view, served — like the portal preview — through the
  // admin reader and the read-only access outcome below, never through
  // the learner's edit check.
  const staffPreview = !previewing && staffPreviewProgramIds.includes(workbook.program_id);
  const db = previewing || staffPreview ? await requireAdminClient() : await createClient();
  const { data: sections, error } = await db
    .from('digital_workbook_sections')
    .select('id,workbook_id,section_number,title,unit,pdf_page,prompts,lesson_id')
    .eq('workbook_id', workbook.id)
    .order('section_number');
  if (error) throw new Error('Workbook sections could not be loaded. Please try again.');
  let typedSections = (sections ?? []) as WorkbookSection[];
  // The learner's authorized chapter rows already expose lesson IDs. Resolve
  // only their route keys here. Pacing may hide the lesson row until its
  // release week, but the lesson page must still open the learner's schedule.
  const lessonIds = [...new Set(typedSections.map(section => section.lesson_id).filter(Boolean))] as string[];
  if (lessonIds.length) {
    const routeReader = await requireAdminClient();
    const lessons = await routeReader.from('course_lessons').select('id,course_id,is_published').in('id', lessonIds);
    if (lessons.error) throw new Error('Workbook theory links could not be loaded.');
    const routes = new Map((lessons.data || []).map((lesson) => [lesson.id, lesson]));
    typedSections = typedSections.map((section) => ({
      ...section,
      course_id: section.lesson_id ? routes.get(section.lesson_id)?.course_id || null : null,
      lesson_published: section.lesson_id ? routes.get(section.lesson_id)?.is_published === true : false,
    }));
  }
  const ids = typedSections.map((section) => section.id);
  let responses: WorkbookResponse[] = [];
  // A course preview has no learner subject: never surface the staff
  // viewer's own saved answers as the previewed workbook's responses.
  if (ids.length && !staffPreview) {
    const result = await db
      .from('digital_workbook_responses')
      .select('section_id,answers,reviewed,version,updated_at')
      .eq('user_id', user.id)
      .in('section_id', ids);
    if (result.error) throw new Error('Saved answers could not be loaded. Please try again.');
    responses = (result.data ?? []) as WorkbookResponse[];
  }
  // The database checks enrollment or this buyer's paid workbook entitlement.
  // Staff previews (portal or signed course) skip that edit check: their
  // access outcome is the read-only one.
  const access = previewing || staffPreview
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
    status: 'ready' as const,
    workbook,
    sections: typedSections,
    responses,
    readOnly: access.data !== true,
    accountId: user.id,
    // Human-readable license label: learners were shown their raw account
    // UUID as "Licensed account: <uuid>". The email identifies the account
    // without exposing an internal identifier.
    accountLabel: (user as { email?: string | null }).email || 'your Elevate account',
    pdfUrl,
  };
}
