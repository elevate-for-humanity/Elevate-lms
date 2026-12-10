/**
 * Auth API - Get Current User
 * Returns the currently authenticated user
 */

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandling } from '@/lib/api';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { COURSE_PREVIEW_COOKIE, isCoursePreviewStaff } from '@/lib/admin/course-preview-cookie';
import { verifyPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';
import { withApiAudit } from '@/lib/audit/withApiAudit';

const _GET = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();

  // Get current user through the shared session resolver: an expired
  // access token with a valid refresh token authenticates instead of
  // answering 401 immediately after sign-in.
  const session = await getVerifiedUser(supabase);
  const user = session.user;

  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
  if (session.status === 'verification_unavailable') {
    return NextResponse.json({ error: 'Sign-in verification is temporarily unavailable.' }, {
      status: 503, headers: { ...headers, 'Retry-After': '5' },
    });
  }
  if (session.status !== 'authenticated' || !user) {
    // Return 401 for unauthenticated requests (not 500). A session that
    // existed but could not be recovered carries its own code so the
    // client can say "sign in again" instead of looping.
    return NextResponse.json(
      {
        error: 'Not authenticated',
        code: session.status === 'session_expired' ? 'SESSION_EXPIRED' : 'UNAUTHORIZED',
      },
      { status: 401, headers }
    );
  }

  // Resolve portal routing through the same verified cookie the destination will use.
  // The account always comes from the session, including when devices switch accounts.
  if (request.nextUrl.searchParams.get('include') === 'portal') {
    const [profile, roles] = await Promise.all([
      supabase.from('profiles').select('role,portal_type,onboarding_completed,is_active,suspended').eq('id', user.id).maybeSingle(),
      supabase.from('user_roles').select('roles(name)').eq('user_id', user.id),
    ]);
    if (profile.error || roles.error) {
      return NextResponse.json({ error: 'Unable to verify your portal access. Please try again.' }, {
        status: 503, headers,
      });
    }
    const secondaryRoles = (roles.data ?? []).flatMap(row => {
      const relations = Array.isArray(row.roles) ? row.roles : [row.roles];
      return relations.flatMap(role => typeof role?.name === 'string' ? [role.name] : []);
    });
    const actor = profile.data;
    const token = request.cookies.get(COURSE_PREVIEW_COOKIE)?.value;
    const preview = token && isCoursePreviewStaff(actor) ? verifyPortalPreviewHandoff(token) : null;
    return NextResponse.json({
      success: true, user: { id: user.id }, secondaryRoles,
      profile: actor && { role: actor.role, portal_type: actor.portal_type, onboarding_completed: actor.onboarding_completed },
      ...(preview && preview.actorId === user.id && { previewCourseId: preview.targetId }),
    }, { headers });
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('id,full_name,role,avatar_url,program_holder_id,tenant_id')
    .eq('id', user.id)
    .maybeSingle();

  return NextResponse.json({
    success: true,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.user_metadata?.first_name,
      lastName: user.user_metadata?.last_name,
      emailConfirmed: user.email_confirmed_at !== null,
      createdAt: user.created_at,
    },
    profile: profile ?? null,
  }, { headers });
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = withApiAudit('/api/auth/me', _GET);
