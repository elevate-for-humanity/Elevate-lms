import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  PORTAL_PREVIEW_ACTOR_COOKIE,
  PORTAL_PREVIEW_COOKIE,
  PORTAL_PREVIEW_SESSION_COOKIE,
} from '@/lib/admin/portal-preview';
import {
  createPortalPreviewHandoff,
  verifyPortalPreviewHandoff,
} from '@/lib/admin/portal-preview-handoff';
import { portalPreviewDestination } from '@/lib/admin/portal-preview-destination';
import { canonicalPreviewUrl } from '@/lib/admin/preview-origin';
import { LMS_HOST } from '@/lib/routing/portal-map';

import {
  clearHostShopPreviewCookies,
  clearUserPreviewCookies,
} from '@/lib/admin/preview-cookie-cleanup';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

const ADMIN_ROLES = new Set(['admin', 'super_admin']);

async function startHandoffPreview(handoffToken: string) {
  const handoff = verifyPortalPreviewHandoff(handoffToken);
  if (!handoff) {
    return NextResponse.json({ error: 'Invalid or expired preview handoff' }, { status: 403 });
  }

  const appUrl = LMS_HOST;
  const db = await requireAdminClient();
  const [{ data: actor }, { data: target }] = await Promise.all([
    db.from('profiles').select('id,role').eq('id', handoff.actorId).maybeSingle(),
    db.from('profiles').select('id,role').eq('id', handoff.targetId).maybeSingle(),
  ]);
  if (
    !actor?.id ||
    !ADMIN_ROLES.has(String(actor.role || '')) ||
    !target?.id ||
    ADMIN_ROLES.has(String(target.role || ''))
  ) {
    return NextResponse.json({ error: 'Invalid preview handoff' }, { status: 403 });
  }

  const response = NextResponse.redirect(`${appUrl}${portalPreviewDestination(target.role)}`, 303);
  response.cookies.set(PORTAL_PREVIEW_COOKIE, target.id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60,
    path: '/',
  });
  response.cookies.set(PORTAL_PREVIEW_ACTOR_COOKIE, actor.id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60,
    path: '/',
  });
  response.cookies.set(
    PORTAL_PREVIEW_SESSION_COOKIE,
    createPortalPreviewHandoff(actor.id, target.id, 60 * 60 * 1000),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 60 * 60,
      path: '/',
    },
  );
  clearHostShopPreviewCookies(response);
  return response;
}

export async function POST(request: NextRequest) {
  const canonical = canonicalPreviewUrl(request);
  if (canonical) return NextResponse.redirect(canonical, 307);
  const contentType = request.headers.get('content-type') || '';
  const handoffToken = contentType.includes('application/json')
    ? String((await request.json().catch(() => null))?.handoff || '').trim()
    : String((await request.formData().catch(() => null))?.get('handoff') || '').trim();

  if (!handoffToken) {
    return NextResponse.json({ error: 'handoff is required' }, { status: 400 });
  }
  return startHandoffPreview(handoffToken);
}

export async function GET(request: NextRequest) {
  const canonical = canonicalPreviewUrl(request);
  if (canonical) return NextResponse.redirect(canonical, 307);
  const appUrl = LMS_HOST;
  if (request.nextUrl.searchParams.get('end') === '1') {
    const response = NextResponse.redirect('https://admin.elevateforhumanity.org/impersonate');
    clearUserPreviewCookies(response);
    clearHostShopPreviewCookies(response);
    return response;
  }

  const targetUserId = request.nextUrl.searchParams.get('user_id')?.trim();
  const handoffToken = request.nextUrl.searchParams.get('handoff')?.trim();
  const handoff = handoffToken ? verifyPortalPreviewHandoff(handoffToken) : null;
  const requestedTargetId = handoff?.targetId || targetUserId;
  const db = await requireAdminClient();

  if (handoff) return startHandoffPreview(handoffToken!);

  const userDb = await createClient();
  const verifiedSession = await getVerifiedUser(userDb);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) {
    const previewPath = targetUserId
      ? `/api/admin/preview?user_id=${encodeURIComponent(targetUserId)}`
      : '/api/admin/preview';
    return NextResponse.redirect(`${appUrl}/login?redirect=${encodeURIComponent(previewPath)}`);
  }

  const { data: actor } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (!ADMIN_ROLES.has(String(actor?.role || ''))) {
    return NextResponse.redirect(new URL('/unauthorized', request.url));
  }

  if (!requestedTargetId)
    return NextResponse.json({ error: 'user_id is required' }, { status: 400 });

  const { data: target } = await db
    .from('profiles')
    .select('id,role')
    .eq('id', requestedTargetId)
    .maybeSingle();
  if (!target?.id || ADMIN_ROLES.has(String(target.role || ''))) {
    return NextResponse.json({ error: 'Eligible preview user not found' }, { status: 404 });
  }

  // All entry points replace the complete signed identity, not just its selector.
  return startHandoffPreview(createPortalPreviewHandoff(user.id, target.id));
}

export async function DELETE() {
  const response = NextResponse.json({ success: true });
  clearUserPreviewCookies(response);
  clearHostShopPreviewCookies(response);
  return response;
}
