// Using Node.js runtime for email compatibility

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { logAuditEvent, AuditActions, getRequestMetadata } from '@/lib/audit';
import { sendCreatorApprovalEmail } from '@/lib/email/sendgrid';
import { toErrorMessage } from '@/lib/safe';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const rateLimited = await applyRateLimit(req, 'api');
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

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { data: adminProfile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();

    if (!adminProfile || !['admin'].includes(adminProfile.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { creatorId } = await req.json();
    const { ipAddress } = getRequestMetadata(req);

    if (!creatorId) {
      return NextResponse.json({ error: 'creatorId is required' }, { status: 400 });
    }

    const { data: creator, error: fetchError } = await supabase
      .from('marketplace_creators')
      .select('user_id, status, profiles(email, full_name)')
      .eq('id', creatorId)
      .maybeSingle();

    if (fetchError || !creator) {
      return NextResponse.json({ error: 'Creator not found' }, { status: 404 });
    }

    const { error } = await supabase
      .from('marketplace_creators')
      .update({ status: 'approved' })
      .eq('id', creatorId);

    if (error) throw error;

    await logAuditEvent({
      userId: user.id,
      action: AuditActions.MARKETPLACE_CREATOR_APPROVED,
      resourceType: 'marketplace_creator',
      resourceId: creatorId,
      ipAddress,
    });

    const profile = creator?.profiles as any;
    if (profile?.email) {
      try {
        await sendCreatorApprovalEmail({
          email: profile.email,
          name: profile.full_name || 'Creator',
        });
      } catch (error) {
        logger.error('Unhandled error', error instanceof Error ? error : undefined);
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: toErrorMessage(err) }, { status: 500 });
  }
}
