import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { revealInvictaVaultItem } from '@/lib/invicta/vault';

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
 * POST /api/apps/invicta/vault/[id]/reveal
 *
 * The one door a secret leaves the vault through for a person: the
 * owning customer, in their own verified session, revealing their
 * own item. The reveal is ledgered (invicta_customer_vault_events,
 * event 'revealed') and stamps the item's last-used time. The
 * response is marked non-cacheable at every layer we control.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;
  const { id } = await params;

  const db = await requireAdminClient();

  try {
    const revealed = await revealInvictaVaultItem(db, user.id, id);
    if (!revealed) {
      return NextResponse.json({ error: 'Vault item not found.' }, { status: 404 });
    }
    return NextResponse.json(
      { item: revealed.item, payload: revealed.payload },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'VAULT_KEY_NOT_CONFIGURED') {
      return NextResponse.json(
        {
          error: 'VAULT_NOT_CONFIGURED',
          message: 'The vault is not configured on this platform yet.',
        },
        { status: 503 },
      );
    }
    throw error;
  }
}
