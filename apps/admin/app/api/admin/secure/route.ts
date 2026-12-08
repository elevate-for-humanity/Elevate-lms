import { NextResponse } from 'next/server';

import { requireRole } from '@/lib/requireRole';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

async function _GET(req: Request) {
  try {
    const rateLimited = await applyRateLimit(req, 'api');
    if (rateLimited) return rateLimited;

    // Get authenticated user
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

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Require sponsor or admin role
    try {
      await requireRole(user.id, 'sponsor');
    } catch (error) {
      try {
        await requireRole(user.id, 'admin');
      } catch (error) {
        return NextResponse.json({ error: 'Insufficient permissions' }, { status: 403 });
      }
    }

    return NextResponse.json({
      secure: true,
      message: 'Access granted to secure admin endpoint',
    });
  } catch (err: any) {
    return NextResponse.json({ err: 'Internal server error' }, { status: 500 });
  }
}
export const GET = withApiAudit('/api/admin/secure', _GET);
