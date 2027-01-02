/**
 * POST /api/org/invite/[token]/accept
 *
 * The marketing accept page (app/(auth)/invite/[token]) has always posted
 * here, but this route never existed — every acceptance on that surface
 * failed at the final click. Accepting claims the invite exactly once and
 * lands the signed-in user in organization_users with the invite's role
 * (lib/org/invites.ts → acceptOrgInvite).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { acceptOrgInvite, OrgInviteError } from '@/lib/org/invites';

export const dynamic = 'force-dynamic';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;

  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: { message: 'Authentication verification is temporarily unavailable. Retry shortly.' } },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }

  if (session.status !== 'authenticated' || !session.user) {
    return NextResponse.json({ error: { message: 'Unauthorized' } }, { status: 401 });
  }

  const db = await requireAdminClient();
  if (!db) {
    return NextResponse.json({ error: { message: 'Service unavailable' } }, { status: 503 });
  }

  try {
    const result = await acceptOrgInvite(db, token, {
      id: session.user.id,
      email: session.user.email,
    });

    return NextResponse.json({
      ok: true,
      organizationId: result.organizationId,
      organizationName: result.organizationName,
      role: result.role,
      alreadyMember: result.alreadyMember,
    });
  } catch (err) {
    if (err instanceof OrgInviteError) {
      return NextResponse.json({ error: { message: err.message } }, { status: err.status });
    }
    return NextResponse.json({ error: { message: 'Failed to accept invitation' } }, { status: 500 });
  }
}
