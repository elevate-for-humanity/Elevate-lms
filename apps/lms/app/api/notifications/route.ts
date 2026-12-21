import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { actionableNoticeFilter } from '@/lib/notifications/actionable-notices';

export const runtime = 'nodejs';

async function _GET(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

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
    const authError = verifiedSession.error;

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const actionable = request.nextUrl.searchParams.get('view') === 'actionable';
    const query = supabase
      .from('notifications')
      .select(actionable ? 'id,title,message,action_url,action_label,created_at,idempotency_key,metadata' : '*')
      .eq('user_id', user.id);
    if (actionable) {
      query.eq('read', false).or(actionableNoticeFilter())
        .in('type', ['message', 'announcement', 'reminder']);
    }
    const { data: notifications, error } = await query.order('created_at', { ascending: false }).limit(50);

    if (error) {
      logger.error('[Notifications] Error', normalizeError(error, 'Notifications error'), getErrorContext(error));
      return NextResponse.json({ error: 'Failed to fetch notifications' }, { status: 500 });
    }

    return NextResponse.json(
      { notifications: notifications || [], ...(actionable ? { userId: user.id } : {}) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    logger.error('[Notifications] Error', normalizeError(error, 'Notifications error'), getErrorContext(error));
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/notifications', _GET);
