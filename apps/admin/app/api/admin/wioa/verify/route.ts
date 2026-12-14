import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { publicUrl } from '@/lib/routing/public-origin';
import { siteUrls } from '@/lib/utils/site-urls';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function _POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  await requireAdmin();

  try {
    const formData = await request.formData();
    const participantId = formData.get('participantId') as string;
    const action = formData.get('action') as string;

    if (!participantId || !['approve', 'deny'].includes(action)) {
      return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    }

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
    const { data: roleProfile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (!roleProfile || !['admin', 'staff'].includes(roleProfile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { error } = await supabase
      .from('wioa_participants')
      .update({
        eligibility_status: action === 'approve' ? 'approved' : 'denied',
        eligibility_verified_at: new Date().toISOString(),
        eligibility_verified_by: user.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', participantId);

    if (error) throw error;

    await logAdminAudit({
      action: AdminAction.WIOA_ELIGIBILITY_VERIFIED,
      actorId: user.id,
      entityType: 'wioa_participants',
      entityId: participantId,
      metadata: { decision: action },
      req: request,
    });

    return NextResponse.redirect(publicUrl(request, '/wioa/verify', siteUrls.admin));
  } catch (error) {
    logger.error('WIOA verification failed', error as Error);
    return NextResponse.json({ error: 'Verification failed' }, { status: 500 });
  }
}
export const POST = withApiAudit('/api/admin/wioa/verify', _POST);
