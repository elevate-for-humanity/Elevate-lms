import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { isCheckpointGateError, checkpointGateResponse } from '@/lib/lms/engine/gate';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  try {
    const supabase = await createClient();
    const verifiedSession = await getVerifiedUser(supabase);
    if (verifiedSession.status === 'verification_unavailable') {
      return NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      );
    }
    const user = verifiedSession.user;
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const { module_id, enrollment_id } = await request.json();
    if (!module_id || !enrollment_id) {
      return NextResponse.json({ error: 'module_id and enrollment_id required' }, { status: 400 });
    }

    // Verify enrollment belongs to user
    const { data: enrollment } = await supabase
      .from('program_enrollments')
      .select('id, user_id, course_id')
      .eq('id', enrollment_id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!enrollment) {
      return NextResponse.json({ error: 'Enrollment not found' }, { status: 404 });
    }

    // Record module completion in lesson_progress or similar
    const { error: progressError } = await supabase.from('lesson_progress').upsert(
      {
        user_id: user.id,
        lesson_id: module_id,
        completed: true,
        completed_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,lesson_id' },
    );

    if (progressError) {
      if (isCheckpointGateError(progressError)) return checkpointGateResponse();
      logger.error('Module completion recording failed', progressError);
      return NextResponse.json({ error: 'Failed to record completion' }, { status: 500 });
    }

    return NextResponse.json({ success: true, completed: true });
  } catch (error) {
    logger.error('Module completion error', normalizeError(error, 'Module completion failed'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/certificates/complete-module', _POST);
