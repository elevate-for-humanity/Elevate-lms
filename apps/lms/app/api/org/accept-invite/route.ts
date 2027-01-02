/**
 * GET  /api/org/accept-invite?token=…
 *   Invite details for the LMS /accept-invite page (which has always
 *   fetched here — this route never existed, so the page could only ever
 *   render its error state).
 *
 * POST /api/org/accept-invite  { token }
 *   Accepts the invite for the signed-in user: claims the invite exactly
 *   once and lands the user in organization_users with the invite's role
 *   (lib/org/invites.ts → acceptOrgInvite).
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requireAdminClient } from '@/lib/supabase/admin';
import { acceptOrgInvite, getOrgInviteByToken, OrgInviteError } from '@/lib/org/invites';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token');
  if (!token) return NextResponse.json({ error: 'Token is required.' }, { status: 400 });

  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });

  const invite = await getOrgInviteByToken(db, token);
  if (!invite || invite.accepted_at || new Date(invite.expires_at) < new Date()) {
    return NextResponse.json({ error: 'Invalid or expired invitation.' }, { status: 404 });
  }

  return NextResponse.json({
    invite: {
      email: invite.email,
      role: invite.role,
      organization_name: invite.organization_name,
      expires_at: invite.expires_at,
    },
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const token = typeof body.token === 'string' ? body.token : '';
  if (!token) return NextResponse.json({ error: 'Token is required.' }, { status: 400 });

  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    return NextResponse.json(
      { error: 'Authentication verification is temporarily unavailable. Retry shortly.' },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }

  if (session.status !== 'authenticated' || !session.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 });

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
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Failed to accept invitation.' }, { status: 500 });
  }
}
