import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeInternalError } from '@/lib/api/safe-error';
import { disconnectConnection } from '@/lib/connections/service';
import { ConnectionError } from '@/lib/connections/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * DELETE /api/admin/dev-studio/connections/by-id/[connectionId]
 *
 * (The by-id segment exists because Next.js forbids sibling dynamic
 * segments with different names: [provider] already occupies this level
 * for the OAuth start/callback routes, whose URLs are registered with
 * the providers and cannot move.)
 *
 * Disconnects one of the signed-in user's own connections: the
 * provider grant is revoked where the provider supports it, the
 * stored credential is destroyed in the vault, and the registry row
 * is marked revoked. A connection id belonging to another user is
 * indistinguishable from one that does not exist.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ connectionId: string }> },
) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  const { connectionId } = await params;
  try {
    const connection = await disconnectConnection({ userId: auth.userId, connectionId });
    return NextResponse.json({ connection });
  } catch (err) {
    if (err instanceof ConnectionError) {
      const status = err.code === 'CONNECTION_NOT_FOUND' ? 404 : 400;
      return NextResponse.json({ error: err.code }, { status });
    }
    return safeInternalError(err, 'Failed to disconnect account');
  }
}
