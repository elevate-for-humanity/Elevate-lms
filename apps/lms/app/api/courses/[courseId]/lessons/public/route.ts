import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveCourseEnrollment } from '@/lib/enrollment/resolve-course-enrollment';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/courses/[courseId]/lessons/public
 *
 * Canonical course syllabus endpoint.
 *
 * Source of truth:
 *   courses -> course_modules -> course_lessons
 *
 * Access tiers:
 *   anonymous / not enrolled -> syllabus metadata only
 *   authenticated + enrolled -> syllabus metadata plus enrollment status
 * Lesson bodies and media are served only by per-lesson authorization boundaries.
 *
 * There is intentionally no file-system or hardcoded UUID fallback here. A
 * missing database course is an integrity error, not permission to expose a
 * bundled legacy copy of course content.
 */
async function _GET(request: NextRequest, { params }: { params: Promise<{ courseId: string }> }) {
  const limited = await applyRateLimit(request, 'pageLoad');
  if (limited) return limited;

  const { courseId } = await params;
  const supabase = await createClient();

  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;

  const isAuthenticated = Boolean(user);
  let isEnrolled = false;

  if (user) {
    const { data: enrollment } = await supabase
      .from('course_enrollments')
      .select('id, status')
      .eq('student_id', user.id)
      .eq('course_id', courseId)
      .in('status', ['active', 'enrolled', 'in_progress', 'completed'])
      .limit(1)
      .maybeSingle();

    isEnrolled = Boolean(enrollment);
    if (!isEnrolled) {
      // Wrong-deny sweep (Dec 29, 2026): the legacy course_enrollments lookup
      // above is unchanged, but a learner enrolled only through the canonical
      // program_enrollments table was reported as not enrolled. Consult the
      // canonical resolver as a fallback before reporting enrolled: false.
      const canonical = await resolveCourseEnrollment(user.id, courseId).catch(() => null);
      const canonicalStatus = String(canonical?.status ?? '').toLowerCase();
      isEnrolled =
        Boolean(canonical) &&
        ['active', 'enrolled', 'in_progress', 'completed', 'confirmed'].includes(canonicalStatus);
    }
  }

  const { data: course, error: courseError } = await supabase
    .from('courses')
    .select('id, title, description, is_active')
    .eq('id', courseId)
    .maybeSingle();

  if (courseError) {
    return NextResponse.json({ error: 'Failed to load course' }, { status: 500 });
  }
  if (!course) {
    return NextResponse.json({ error: 'Course not found' }, { status: 404 });
  }

  const [lessonsResult, modulesResult] = await Promise.all([
    supabase
      .from('course_lessons')
      .select(
        'id, course_id, module_id, title, lesson_number:order_index, order_index, duration_minutes, is_required, is_published, content_type:lesson_type',
      )
      .eq('course_id', courseId)
      .eq('is_published', true)
      .order('order_index', { ascending: true }),
    supabase
      .from('course_modules')
      .select('id, title, description, order_index')
      .eq('course_id', courseId)
      .order('order_index', { ascending: true }),
  ]);

  if (lessonsResult.error) {
    return NextResponse.json({ error: 'Failed to load lessons' }, { status: 500 });
  }
  if (modulesResult.error) {
    return NextResponse.json({ error: 'Failed to load modules' }, { status: 500 });
  }

  const payload = {
    course,
    modules: modulesResult.data ?? [],
    lessons: lessonsResult.data ?? [],
    enrolled: isEnrolled,
    authenticated: isAuthenticated,
  };

  if (!isEnrolled) {
    return NextResponse.json(stripSensitiveFields(payload), { headers: { 'Cache-Control': 'private, no-store' } });
  }

  return NextResponse.json(payload, { headers: { 'Cache-Control': 'private, no-store' } });
}

function stripSensitiveFields(data: {
  course: unknown;
  modules: unknown[];
  lessons: Array<Record<string, any>>;
  enrolled: boolean;
  authenticated: boolean;
}) {
  return {
    course: data.course,
    modules: data.modules,
    enrolled: false,
    authenticated: data.authenticated,
    lessons: data.lessons.map((lesson) => ({
      id: lesson.id,
      course_id: lesson.course_id,
      module_id: lesson.module_id,
      title: lesson.title,
      lesson_number: lesson.lesson_number,
      order_index: lesson.order_index,
      duration_minutes: lesson.duration_minutes,
      is_required: lesson.is_required,
      is_published: lesson.is_published,
      content_type: lesson.content_type,
    })),
  };
}

export const GET = withApiAudit('/api/courses/[courseId]/lessons/public', _GET);
