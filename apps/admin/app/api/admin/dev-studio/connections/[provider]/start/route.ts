import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeInternalError } from '@/lib/api/safe-error';
import { resolveTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { startConnection } from '@/lib/connections/service';
import { isConnectionProvider } from '@/lib/connections/providers';
import { ConnectionError } from '@/lib/connections/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/admin/dev-studio/connections/[provider]/start
 *
 * Begins the OAuth web flow for the signed-in user's own account.
 * Returns the provider authorize URL; the client navigates the user
 * there. The signed state binds provider + user + tenant, so the
 * callback can only ever complete the connection for this user.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  const { provider } = await params;
  if (!isConnectionProvider(provider)) {
    return NextResponse.json({ error: 'CONNECTION_PROVIDER_UNKNOWN' }, { status: 404 });
  }

  try {
    const tenantId = await resolveTenantIdForUser(auth.userId).catch(() => null);
    const { authorizeUrl } = await startConnection({
      userId: auth.userId,
      tenantId,
      provider,
      origin: request.nextUrl.origin,
    });
    return NextResponse.json({ authorizeUrl });
  } catch (err) {
    if (err instanceof ConnectionError) {
      const status = err.code === 'CONNECTION_PROVIDER_NOT_CONFIGURED' || err.code === 'CONNECTION_NOT_CONFIGURED' ? 503 : 400;
      return NextResponse.json({ error: err.code }, { status });
    }
    return safeInternalError(err, 'Failed to start connection');
  }
}
