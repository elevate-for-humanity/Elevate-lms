import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import { requireAdminClient } from '@/lib/supabase/admin';
import EPA608PracticeCenter from './EPA608PracticeCenter';
import HvacEnrollmentRequired, {
  buildHvacModulePreview,
} from '../HvacEnrollmentRequired';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'EPA 608 Practice Center',
  description: 'Practice Core and EPA Section 608 Types I, II, and III with saved readiness results.',
};

export default async function EPA608PracticePage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/programs/hvac-technician/practice');

  const db = await requireAdminClient();
  const { data: course } = await db.from('courses').select('id, title, description').eq('slug', 'hvac-technician').eq('is_active', true).maybeSingle();
  if (!course) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-24">
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-2xl font-bold text-slate-950">HVAC course is not published yet</h1>
          <p className="mt-3 text-slate-700">
            Course materials will be available here after the course is published.
          </p>
        </div>
      </main>
    );
  }

  const { data: enrollment } = await db
    .from('enrollments')
    .select('id')
    .eq('course_id', course.id)
    .eq('user_id', user.id)
    .eq('status', 'active')
    .maybeSingle();
  if (!enrollment) {
    // Locked practice center, rendered in place on this same URL — never a
    // 404 and never a bounce to the dashboard. The preview shows published
    // module/lesson titles only; practice content stays locked.
    const [{ data: previewModules }, { data: previewLessons }] = await Promise.all([
      db
        .from('course_modules')
        .select('id, title, description, order_index')
        .eq('course_id', course.id)
        .eq('is_published', true)
        .order('order_index', { ascending: true }),
      db
        .from('course_lessons')
        .select('id, module_id, title, duration_minutes, order_index')
        .eq('course_id', course.id)
        .eq('is_published', true)
        .order('order_index', { ascending: true }),
    ]);
    return (
      <HvacEnrollmentRequired
        courseId={String(course.id)}
        title={String(course.title ?? 'EPA 608 Practice Center')}
        description={course.description ? String(course.description) : null}
        modules={buildHvacModulePreview(previewModules, previewLessons)}
        variant="practice"
      />
    );
  }

  return <main className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6"><div className="mx-auto max-w-5xl"><EPA608PracticeCenter courseId={String(course.id)} /></div></main>;
}
