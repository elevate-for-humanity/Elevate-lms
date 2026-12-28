import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  createInvictaVaultItem,
  listInvictaVaultItems,
  validateInvictaVaultInput,
} from '@/lib/invicta/vault';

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
 * GET /api/apps/invicta/vault
 *
 * The customer's vault items as METADATA ONLY — labels, kinds,
 * username hints, last-used times. A secret is never in this
 * response; it leaves the vault only through the reveal route.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const items = await listInvictaVaultItems(db, user.id);
  return NextResponse.json({ items });
}

/**
 * POST /api/apps/invicta/vault  { label, kind, username?, secret, note? }
 *
 * Seal a login or key into the customer's own vault. The plaintext is
 * encrypted in the vault module before it is stored; this route never
 * logs or echoes it.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  let input;
  try {
    input = validateInvictaVaultInput(payload as Record<string, unknown>);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'That item could not be saved.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();

  try {
    const item = await createInvictaVaultItem(db, user.id, input);
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === 'VAULT_KEY_NOT_CONFIGURED') {
      return NextResponse.json(
        {
          error: 'VAULT_NOT_CONFIGURED',
          message: 'The vault is not configured on this platform yet. Your item was not saved.',
        },
        { status: 503 },
      );
    }
    throw error;
  }
}
