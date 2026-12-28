import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { safeInternalError } from '@/lib/api/safe-error';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getInvictaAccess } from '@/lib/invicta/access';
import { startConnection } from '@/lib/connections/service';
import { isConnectionProvider } from '@/lib/connections/providers';
import { ConnectionError } from '@/lib/connections/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/apps/invicta/connections/[provider]/start
 *
 * Customer-facing counterpart of the admin Dev Studio start route:
 * begins the OAuth web flow for the signed-in Invicta customer's own
 * account. Returns the provider authorize URL; the client navigates
 * the user there. The signed state binds provider + user + tenant, so
 * the callback can only ever complete the connection for this user.
 * The marketing callbackPath is passed at both start and complete so
 * the authorize-time and token-exchange redirect_uris match
 * byte-for-byte. The service resolves that path against the canonical
 * public marketing origin — never the request origin, which in the
 * production runtime is the internal listener address.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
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
  if (!user?.id) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  // Trial containment (owner ruling, Dec 28, 2026): during the free
  // trial the work stays in Invicta — a trial account cannot connect
  // its own GitHub/Supabase workspace and take trial-built work out.
  // Connections open for paying accounts: an active subscription, or a
  // trial-expired account running on purchased credits. Fails closed
  // on any access-read error.
  const adminDb = await requireAdminClient().catch(() => null);
  const invictaAccess = adminDb
    ? await getInvictaAccess(user.id, adminDb as never).catch(() => null)
    : null;
  if (!invictaAccess?.allowed || invictaAccess.status === 'trial') {
    return NextResponse.json(
      {
        error: 'CONNECTIONS_LOCKED_DURING_TRIAL',
        message:
          'Workspace connections open when your account is a paying one. During your free trial your work stays inside Invicta — upgrade to a plan to connect your own GitHub and Supabase.',
      },
      { status: 403 },
    );
  }

  const { provider } = await params;
  if (!isConnectionProvider(provider)) {
    return NextResponse.json({ error: 'CONNECTION_PROVIDER_UNKNOWN' }, { status: 400 });
  }

  try {
    const tenantId = await resolveTenantIdForUser(user.id).catch(() => null);
    const { authorizeUrl } = await startConnection({
      userId: user.id,
      tenantId,
      provider,
      callbackPath: `/api/apps/invicta/connections/${provider}/callback`,
    });
    return NextResponse.json({ authorizeUrl });
  } catch (err) {
    if (err instanceof ConnectionError) {
      const status =
        err.code === 'CONNECTION_PROVIDER_NOT_CONFIGURED' || err.code === 'CONNECTION_NOT_CONFIGURED'
          ? 503
          : 400;
      return NextResponse.json({ error: err.code }, { status });
    }
    return safeInternalError(err, 'Failed to start connection');
  }
}
