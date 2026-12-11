import { logger } from '@/lib/logger';
import { getErrorContext, normalizeError } from '@/lib/errors/normalize-error';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const dynamic = 'force-dynamic';

async function _GET(request: Request) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const supabase = await createClient();
    const verifiedSession = await getVerifiedUser(supabase);
    const user = verifiedSession.user;

    if (!user) {
      return NextResponse.json({ isAdmin: false, error: 'Not authenticated' });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    const isAdmin = profile?.role === 'admin' || profile?.role === 'super_admin';

    return NextResponse.json({
      isAdmin,
      role: profile?.role || 'user',
      userId: user.id,
    });
  } catch (error) {
    logger.error('Admin check error', normalizeError(error, 'Admin check failed'), getErrorContext(error));
    return NextResponse.json({ isAdmin: false, error: 'Check failed' });
  }
}
export const GET = withApiAudit('/api/auth/check-admin', _GET);
