import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { safeInternalError } from '@/lib/api/safe-error';
import { disconnectConnection, listConnectionSurface } from '@/lib/connections/service';
import { isConnectionProvider } from '@/lib/connections/providers';
import { ConnectionError } from '@/lib/connections/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * POST /api/apps/invicta/connections/[provider]/disconnect
 *
 * Customer-facing counterpart of the start route: disconnects the
 * signed-in Invicta customer's own connection for the provider. The
 * connection is resolved from the customer's own connection surface —
 * a client-supplied connection id is never read or trusted — so a
 * customer can only ever disconnect their own account.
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

  const { provider } = await params;
  if (!isConnectionProvider(provider)) {
    return NextResponse.json({ error: 'CONNECTION_PROVIDER_UNKNOWN' }, { status: 400 });
  }

  const surface = await listConnectionSurface(user.id, 'customer');
  const entry = surface.find((candidate) => candidate.provider === provider);
  if (!entry?.connection) {
    return NextResponse.json({ error: 'CONNECTION_NOT_FOUND' }, { status: 404 });
  }

  try {
    const connection = await disconnectConnection({
      userId: user.id,
      connectionId: entry.connection.id,
    });
    return NextResponse.json({ connection });
  } catch (err) {
    if (err instanceof ConnectionError) {
      const status =
        err.code === 'CONNECTION_NOT_FOUND'
          ? 404
          : err.code === 'CONNECTION_STORE_UNAVAILABLE' || err.code === 'CONNECTION_NOT_CONFIGURED'
            ? 503
            : 400;
      return NextResponse.json({ error: err.code }, { status });
    }
    return safeInternalError(err, 'Failed to disconnect');
  }
}
