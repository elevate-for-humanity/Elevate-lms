import { safeInternalError } from '@/lib/api/safe-error';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { createClient } from '@/lib/supabase/server';

import { NextResponse } from 'next/server';
import { toErrorMessage } from '@/lib/safe';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { assertLessonAccess, accessErrorResponse } from '@/lib/lms/access-control';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _POST(
  request: Request,
  { params }: { params: Promise<{ courseId: string; lessonId: string }> },
) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();
    const { lessonId } = await params;
    // Shared session resolution: a lesson left open past the access
    // token's lifetime still saves progress — the resolver recovers the
    // session from its refresh token instead of answering a flat 401.
    const session = await getVerifiedUser(supabase);
    if (session.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error:
            'Sign-in verification is temporarily unavailable. Keep your progress open and retry saving.',
        },
        { status: 503 },
      );
    }
    if (session.status !== 'authenticated' || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const user = session.user;

    try {
      await assertLessonAccess(user.id, lessonId);
    } catch (e) {
      const { status, body } = accessErrorResponse(e);
      return NextResponse.json(body, { status });
    }

    const { progress } = await request.json();

    const { error } = await supabase.from('lesson_progress').upsert(
      {
        user_id: user.id,
        lesson_id: lessonId,
        progress_seconds: progress,
        last_watched: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,lesson_id' },
    );

    if (error) {
      return safeInternalError(error as Error, 'Internal server error');
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/courses/[courseId]/lessons/[lessonId]/progress', _POST);
