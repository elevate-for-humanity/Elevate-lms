import 'server-only';
import { cookies } from 'next/headers';
import type { SupabaseClient } from '@/lib/supabase';
import { COURSE_PREVIEW_COOKIE, isCoursePreviewStaff } from '@/lib/admin/course-preview-cookie';
import { verifyPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';

/**
 * Signed staff previews of workbooks.
 *
 * Two signed preview contexts exist: the portal preview (an administrator
 * viewing a learner's portal as that learner) and the course preview (a
 * staff member's signed handoff into one course). Both are read-only
 * windows. The workbook loaders and the workbook save route consult this
 * module so a preview is served by the workbook's read-only access path
 * instead of the learner's access path: the learner path decides access
 * with the edit check (`can_edit_digital_workbook` — enrollment or a
 * store purchase on the *viewer's own* account), which can deny a
 * preview outright when the session's RLS read is not satisfied, or —
 * when the staff account also carries an entitlement — silently make
 * the preview editable and writable under the staff account.
 */

/**
 * Program ids covered by the signed-in staff member's signed course
 * preview (at most one course preview can be active). Empty when there
 * is no valid preview, when the handoff belongs to a different actor, or
 * when the actor is not active staff.
 */
export async function staffCoursePreviewProgramIds(
  admin: SupabaseClient,
  userId: string,
): Promise<string[]> {
  const token = (await cookies()).get(COURSE_PREVIEW_COOKIE)?.value || '';
  const handoff = token ? verifyPortalPreviewHandoff(token) : null;
  if (!handoff || handoff.actorId !== userId) return [];
  const { data: actor } = await admin
    .from('profiles')
    .select('role,is_active,suspended')
    .eq('id', handoff.actorId)
    .maybeSingle();
  if (!isCoursePreviewStaff(actor)) return [];
  const { data: course } = await admin
    .from('courses')
    .select('program_id')
    .eq('id', handoff.targetId)
    .maybeSingle();
  return course?.program_id ? [String(course.program_id)] : [];
}

/**
 * True when a workbook write attempted by `userId` would be a write
 * through a staff preview: either a portal preview of another user is
 * active, or a signed course preview covers the workbook's program.
 * Preview writes are refused so a preview can never create or change a
 * learner's saved answers.
 */
export async function isWorkbookStaffPreview(
  admin: SupabaseClient,
  userId: string,
  workbookId: string,
): Promise<boolean> {
  const subject = await resolvePortalPreviewSubject(admin, userId);
  if (subject.previewing) return true;
  const programIds = await staffCoursePreviewProgramIds(admin, userId);
  if (!programIds.length) return false;
  const { data: workbook } = await admin
    .from('digital_workbooks')
    .select('program_id')
    .eq('id', workbookId)
    .maybeSingle();
  return Boolean(workbook?.program_id && programIds.includes(String(workbook.program_id)));
}
