import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  INVICTA_PERMISSION_ACTIONS,
  getInvictaPermissions,
  setInvictaPermissions,
  validateInvictaPermissionsPatch,
} from '@/lib/invicta/permissions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type AuthedUser = { id: string; email?: string };

/**
 * Shared session resolution for the Invicta customer API, mirroring the
 * jobs route idiom: a provider outage is a 503 (retryable), a missing
 * session is a 401. Every query below is scoped to the returned user's id
 * server-side — a client-supplied user id is never read or trusted.
 */
async function resolveCustomer(): Promise<
  { user: AuthedUser; supabase: Awaited<ReturnType<typeof createClient>> } | { response: NextResponse }
> {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return {
      response: NextResponse.json(
        {
          error: 'AUTH_PROVIDER_UNAVAILABLE',
          message: 'Authentication verification is temporarily unavailable. Retry shortly.',
        },
        { status: 503, headers: { 'Retry-After': '30' } },
      ),
    };
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return { response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }) };
  }
  return { user: { id: user.id, email: user.email }, supabase };
}

/**
 * GET /api/apps/invicta/permissions
 *
 * The permission catalog with the customer's effective mode for each
 * action (their own setting where they have one, the catalog default
 * where they don't).
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const permissions = await getInvictaPermissions(db, user.id);
  return NextResponse.json({
    actions: INVICTA_PERMISSION_ACTIONS.map((action) => ({
      key: action.key,
      label: action.label,
      description: action.description,
      defaultMode: action.defaultMode,
      mode: permissions[action.key] ?? action.defaultMode,
    })),
    permissions,
  });
}

/**
 * PUT /api/apps/invicta/permissions  { "<actionKey>": "allow"|"ask"|"deny", ... }
 *
 * Set the customer's own modes. Unknown actions and modes are a 400,
 * never silently stored.
 */
export async function PUT(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  let patch;
  try {
    patch = validateInvictaPermissionsPatch(payload as Record<string, unknown>);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Those permissions could not be saved.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();

  const permissions = await setInvictaPermissions(db, user.id, patch);
  return NextResponse.json({ permissions });
}
