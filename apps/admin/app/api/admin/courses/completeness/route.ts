import { NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadCourseCompletenessReport } from '@/lib/admin/course-completeness-report';

export const dynamic = 'force-dynamic';

// Per-course completeness for the publish/feature override gate (Dec 7,
// 2026, C1): the Course Builder asks this before publishing so an
// incomplete course can only go live through an explicit confirmation
// that names the gaps.
export async function GET(request: Request) {
  const actor = await apiRequireRoles(request, ['admin', 'super_admin', 'staff'], {
    adminOverride: true,
  });
  if (actor.error) return actor.error;
  const courseId = new URL(request.url).searchParams.get('courseId');
  if (!courseId) {
    return NextResponse.json({ error: 'courseId is required' }, { status: 400 });
  }
  const db = await requireAdminClient();
  const rows = await loadCourseCompletenessReport(db, courseId);
  if (!rows.length) return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  return NextResponse.json({ course: rows[0] });
}
