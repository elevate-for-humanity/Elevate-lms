import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getUserEnrollments } from '@/lib/enrollments/getUserEnrollments';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';

async function _GET(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();

    // Shared session resolution: an expired access token with a valid
    // refresh token authenticates; a temporary verification failure is
    // a 503 (the carve-out the workbook and /api/auth/me routes already
    // had), never a flat 401 that reads as "signed out".
    const session = await getVerifiedUser(supabase);

    if (session.status === 'verification_unavailable') {
      return NextResponse.json(
        { error: 'Sign-in verification is temporarily unavailable.' },
        { status: 503, headers: { 'Retry-After': '5' } },
      );
    }
    if (session.status !== 'authenticated' || !session.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const result = await getUserEnrollments(session.user.id);

    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    return NextResponse.json({ enrollments: result.enrollments });
  } catch (error) {
    logger.error('Error fetching enrollments', normalizeError(error, 'Failed to fetch enrollments'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/enrollments/me', _GET);
