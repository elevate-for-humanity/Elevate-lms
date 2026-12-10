// PUBLIC ROUTE: sign-in endpoint — no auth possible
/**
 * Auth API - Sign In
 * Authenticates user with email and password.
 * Protected with rate limiting and input validation.
 *
 * Session tokens are persisted only through Supabase's shared-domain cookie
 * response. They are intentionally not echoed into JSON.
 */

import { after, NextRequest, NextResponse } from 'next/server';
import { withErrorHandling, APIErrors } from '@/lib/api';
import { createAuthResponseClient } from '@/lib/supabase/auth-response';
import { getServerPublicSupabaseConfig } from '@/lib/supabase/public-config';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { signInSchema } from '@/lib/api/validation-schemas';
import { setVerifiedApiAuditActor, withApiAudit } from '@/lib/audit/withApiAudit';
import { requireAdminClient } from '@/lib/supabase/admin';
import { isQaE2EIdentity } from '@/lib/qa/is-qa-e2e-identity';
import { logger } from '@/lib/logger';
import { notifyPortalAuthEvent, resolvePortalKind } from '@/lib/auth/portal-auth-notify';

const _POST = withErrorHandling(async (request: NextRequest) => {
  const rateLimited = await applyRateLimit(request, 'auth');
  if (rateLimited) return rateLimited as NextResponse;

  const config = getServerPublicSupabaseConfig();
  if (!config) {
    return NextResponse.json(
      { error: 'Authentication service is temporarily unavailable.', code: 'AUTH_UNAVAILABLE' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON in request body', code: 'BAD_REQUEST' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const validated = signInSchema.safeParse(body);
  if (!validated.success) {
    return NextResponse.json(
      { error: 'Invalid sign-in request.', code: 'VALIDATION_ERROR' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const { email, password } = validated.data;
  const { client: supabase, writeCookies } = createAuthResponseClient(config, () => request.cookies.getAll());
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    if (error.message.includes('Invalid login credentials')) {
      throw APIErrors.unauthorized('Invalid email or password');
    }
    if (error.message.includes('Email not confirmed')) {
      throw APIErrors.unauthorized('Please confirm your email before signing in');
    }
    throw APIErrors.external('Supabase Auth');
  }

  if (!data.user || !data.session) {
    throw APIErrors.internal('Authentication failed');
  }

  const response = NextResponse.json(
    {
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email,
        firstName: data.user.user_metadata?.first_name,
        lastName: data.user.user_metadata?.last_name,
      },
    },
    {
      headers: {
        'Cache-Control': 'no-store, private, max-age=0',
      },
    },
  );
  writeCookies(response, request.headers.get('host') ?? request.nextUrl.hostname);
  setVerifiedApiAuditActor(request, data.user.id);

  // Do not hold the session cookie response behind staff lookups or email delivery.
  const signedInUser = data.user;
  if (!isQaE2EIdentity(signedInUser.email)) {
    after(async () => {
      try {
        const db = await requireAdminClient();
        const [profileResult, apprenticeResult, partnerResult] = await Promise.all([
          db.from('profiles').select('full_name,email').eq('id', signedInUser.id).maybeSingle(),
          db
            .from('apprentices')
            .select('id')
            .eq('user_id', signedInUser.id)
            .eq('status', 'active')
            .maybeSingle(),
          db
            .from('partner_users')
            .select(
              'partner_id,status,partners(name,shop_name,status,approval_status,is_active,partner_type)',
            )
            .eq('user_id', signedInUser.id)
            .in('status', ['active', 'approved']),
        ]);
        const lookupError = profileResult.error || apprenticeResult.error || partnerResult.error;
        if (lookupError) throw lookupError;
        const profile = profileResult.data;
        const apprentice = apprenticeResult.data;
        const partnerLinks = partnerResult.data;
        const activeHostLink = (partnerLinks ?? []).find((link: any) => {
          const partner = link.partners;
          return (
            partner &&
            partner.status === 'active' &&
            partner.approval_status === 'approved' &&
            partner.is_active !== false &&
            ['host_shop', 'barber', 'training_site', 'cosmetology_school', 'salon'].includes(
              String(partner.partner_type || ''),
            )
          );
        });
        const rolePortal = await resolvePortalKind(db, signedInUser.id);
        const portal = apprentice ? 'Apprentice' : activeHostLink ? 'Host Shop' : rolePortal;
        const displayName = profile?.full_name || profile?.email || signedInUser.email || 'Portal user';
        const shopName = activeHostLink
          ? (activeHostLink as any).partners?.shop_name || (activeHostLink as any).partners?.name
          : null;
        await notifyPortalAuthEvent({
          event: 'signin',
          portal,
          userId: signedInUser.id,
          email: signedInUser.email,
          name: displayName,
          extra: shopName ? { shop: shopName } : undefined,
        });
      } catch (error) {
        // Do not write the address, credentials, or provider payload to the log.
        logger.warn('Sign-in notification failed', {
          userId: signedInUser.id, errorType: error instanceof Error ? error.name : 'NotificationError',
        });
      }
    });
  }

  return response;
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const POST = withApiAudit('/api/auth/signin', _POST);
