// PUBLIC ROUTE: sign-out endpoint — clears session
/**
 * Auth API - Sign Out
 * Logs out the current user
 */

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandling, APIErrors } from '@/lib/api';
import { clearHostShopPreviewCookies, clearUserPreviewCookies } from '@/lib/admin/preview-cookie-cleanup';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { notifyPortalAuthEvent, resolvePortalKind } from '@/lib/auth/portal-auth-notify';
import { siteUrls } from '@/lib/utils/site-urls';

const _POST = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'auth');
  if (rateLimited) return rateLimited;

  const supabase = await createClient();

  // Capture the identity before the session is cleared so the owner can be told
  // which portal was signed out of. Best-effort and isolated from sign-out.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { error } = await supabase.auth.signOut();

  if (!error && user) {
    try {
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

  // Build the redirect from the canonical LMS origin, never from
  // request.url: behind the Cloud Run/proxy hop request.url carries the
  // container's internal origin (0.0.0.0), which sent browsers to an
  // unreachable address on sign-out.
  const response = NextResponse.redirect(
    new URL(error ? '/login?error=signout-failed' : '/', siteUrls.app),
    303,
  );
  clearUserPreviewCookies(response);
  clearHostShopPreviewCookies(response);
  return response;
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const POST = withApiAudit('/api/auth/signout', _POST);
