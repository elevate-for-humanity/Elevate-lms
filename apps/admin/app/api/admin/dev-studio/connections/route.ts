import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeInternalError } from '@/lib/api/safe-error';
import { listConnectionSurface } from '@/lib/connections/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/dev-studio/connections
 *
 * The signed-in user's connected accounts, from the registry — real
 * per-user state, never env-derived. The response carries the public
 * projection only (no secret key names, no token material).
 */
export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;

  try {
    const providers = await listConnectionSurface(auth.userId);
    return NextResponse.json({ providers });
  } catch (err) {
    return safeInternalError(err, 'Failed to load connected accounts');
  }
}
