import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import TranscriptContent from './TranscriptContent';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'My Transcript',
  robots: { index: false, follow: false },
};

type CompetencyStatus = 'completed' | 'in_progress' | 'not_started';

export default async function TranscriptPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) redirect('/login?redirect=/transcript');

  const db = await requireAdminClient();

  const { data: enrollment } = await db
    .from('program_enrollments')
    .select('id, progress_percent, enrolled_at, completed_at, course_id, training_courses(id, title)')
    .eq('user_id', user.id)
    .order('enrolled_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: profile } = await db
    .from('profiles')
    .select('full_name, email')
    .eq('id', user.id)
    .maybeSingle();

  const courseId = (enrollment?.training_courses as any)?.id ?? enrollment?.course_id;
  const { data: lessons } = courseId
    ? await db
        .from('lms_lessons')
        .select('id, title, lesson_number, step_type, module_id')
        .eq('course_id', courseId)
    : { data: [] };

  const lessonIds = (lessons ?? []).map((l: any) => l.id);
  const { data: progress } =
    lessonIds.length > 0
      ? await db
          .from('lesson_progress')
          .select('lesson_id, completed')
          .eq('user_id', user.id)
          .in('lesson_id', lessonIds)
      : { data: [] };

  const { data: checkpointScores } = await db
    .from('checkpoint_scores')
    .select('lesson_id, passed, score')
    .eq('user_id', user.id);

  const progressMap = new Map((progress ?? []).map((p: any) => [p.lesson_id, p.completed]));
  const checkpointMap = new Map((checkpointScores ?? []).map((c: any) => [c.lesson_id, c]));

  const allLessons = lessons ?? [];
  const completedLessons = allLessons.filter((l: any) => progressMap.get(l.id)).length;
  const checkpointLessons = allLessons.filter((l: any) => l.step_type === 'checkpoint');
  const checkpointsPassed = checkpointLessons.filter((l: any) => checkpointMap.get(l.id)?.passed).length;

  const { data: modules } = courseId
    ? await db
        .from('modules')
        .select('id, title, order_index')
        .eq('course_id', courseId)
        .order('order_index')
    : { data: [] };

  const domains = (modules ?? []).map((mod: any, idx: number) => {
    const modLessons = allLessons.filter((l: any) => l.module_id === mod.id);
    const completedCount = modLessons.filter((l: any) => progressMap.get(l.id)).length;
    return {
      code: `M${String(idx + 1).padStart(2, '0')}`,
      name: mod.title,
      theoryHours: modLessons.filter((l: any) => l.step_type === 'lesson').length,
      ojtHours: modLessons.filter((l: any) => l.step_type === 'lab').length,
      completedCount,
      totalCount: modLessons.length,
      competencies: modLessons.map((l: any) => {
        const cp = checkpointMap.get(l.id);
        const done = progressMap.get(l.id);
        const status: CompetencyStatus = done ? 'completed' : cp ? 'in_progress' : 'not_started';
        return {
          code: `M${String(idx + 1).padStart(2, '0')}-${String(l.lesson_number ?? 0).padStart(2, '0')}`,
          name: l.title,
          type: l.step_type ?? 'lesson',
          status,
          score: cp?.score ?? null,
        };
      }),
    };
  });

  const courseTitle = (enrollment?.training_courses as any)?.title ?? 'Training Program';

  return (
    <TranscriptContent
      student={{
        full_name: profile?.full_name ?? user.email ?? 'Student',
        email: profile?.email ?? user.email ?? '',
        enrolled_at: enrollment?.enrolled_at ?? null,
        program_title: courseTitle,
        progress: enrollment?.progress_percent ?? 0,
        completed_at: enrollment?.completed_at ?? null,
      }}
      domains={domains}
      totalTheoryHours={domains.reduce((s: number, d: any) => s + d.theoryHours, 0)}
      totalOjtHours={domains.reduce((s: number, d: any) => s + d.ojtHours, 0)}
      completedLessons={completedLessons}
      totalLessons={allLessons.length}
      checkpointsPassed={checkpointsPassed}
      totalCheckpoints={checkpointLessons.length}
      generatedAt={new Date().toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })}
    />
  );
}
