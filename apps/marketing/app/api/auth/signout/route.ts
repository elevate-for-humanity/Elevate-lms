// PUBLIC ROUTE: sign-out endpoint — clears session
/**
 * Auth API - Sign Out
 * Logs out the current user
 */

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandling, APIErrors } from '@/lib/api';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { publicUrl } from '@/lib/routing/public-origin';
import { siteUrls } from '@/lib/utils/site-urls';

const _POST = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'auth');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();

  // Capture identity before clearing the session so the owner knows who left.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase.auth.signOut();

  if (!error && user) {
    try {
      const { notifyPortalAuthEvent, resolvePortalKind } = await import(
        '@/lib/auth/portal-auth-notify'
      );
      const { requireAdminClient } = await import('@/lib/supabase/admin');
      const db = await requireAdminClient();
      await notifyPortalAuthEvent({
        event: 'signout',
        portal: await resolvePortalKind(db, user.id),
        userId: user.id,
        email: user.email,
      });
    } catch {
      // Sign-out succeeded; monitoring is best-effort and isolated.
    }
  }

  // Redirect from the public origin, never request.url: behind the proxy
  // hop request.url carries the internal bind origin (0.0.0.0:3000).
  if (error) {
    return NextResponse.redirect(publicUrl(request, '/login?error=signout-failed', siteUrls.site), 303);
  }

  return NextResponse.redirect(publicUrl(request, '/', siteUrls.site), 303);
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const POST = withApiAudit('/api/auth/signout', _POST);
