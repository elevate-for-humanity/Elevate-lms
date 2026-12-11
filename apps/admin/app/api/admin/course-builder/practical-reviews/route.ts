import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminClient } from '@/lib/supabase/admin';
import { requireApiRole } from '@/lib/auth/require-api-role';
import { practicalReviewerCourseIds, reviewCoursePractical } from '@/lib/lms/course-practical-workflow';

const ReviewSchema = z.object({
  submissionId: z.string().uuid(),
  decision: z.enum(['approved', 'revision_required', 'rejected']),
  competencyResults: z.record(z.string(), z.boolean()),
  comments: z.string().min(3).max(4000),
});

async function reviewer() {
  const auth = await requireApiRole(['admin', 'super_admin', 'instructor', 'staff', 'org_admin']);
  if (auth instanceof NextResponse) return auth;
  const user = auth.user;
  const db = await requireAdminClient();
  try { return { db, user, courseIds: await practicalReviewerCourseIds(db, user.id) }; }
  catch { return null; }
}

export async function GET() {
  const actor = await reviewer();
  if (actor instanceof NextResponse) return actor;
  if (!actor) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  let query = actor.db
    .from('course_practical_submissions')
    .select('*,course_practical_reviews(*)')
    // HVAC written evidence belongs only in the licensed, cohort-scoped queue.
    .not('lesson_id', 'in', '(5aeceec0-92a6-49d6-9218-cce0ab5c99e6,71f4a5cb-677e-49b2-bec1-a690ab9f20c6,42564382-7bf8-424e-8560-68b5b0a7897a,8be12981-5829-487b-8769-90a8a479d1b0)')
    .in('status', ['submitted', 'in_review'])
    .order('submitted_at');
  if (actor.courseIds) {
    if (!actor.courseIds.length) return NextResponse.json({ submissions: [] });
    query = query.in('course_id', actor.courseIds);
  }
  const result = await query;
  if (result.error)
    return NextResponse.json({ error: 'Unable to load review queue' }, { status: 500 });
  return NextResponse.json({ submissions: result.data });
}

export async function POST(request: NextRequest) {
  const actor = await reviewer();
  if (actor instanceof NextResponse) return actor;
  if (!actor) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const parsed = ReviewSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: 'Invalid practical review' }, { status: 400 });
  try {
    const result = await reviewCoursePractical(actor.db, actor.user.id, parsed.data);
    return NextResponse.json({ success: true, ...result });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Unable to save practical review';
    return NextResponse.json({ error: message }, { status: message === 'PRACTICAL_REVIEW_FORBIDDEN' ? 403 : message.startsWith('PRACTICAL_') ? 409 : 500 });
  }
}
