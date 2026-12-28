import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { deleteInvictaVaultItem } from '@/lib/invicta/vault';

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
 * DELETE /api/apps/invicta/vault/[id]
 *
 * Destroy one of the customer's own vault items. The deletion is
 * ledgered in invicta_customer_vault_events; the sealed payload is
 * gone with the row.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;
  const { id } = await params;

  const db = await requireAdminClient();

  const deleted = await deleteInvictaVaultItem(db, user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'Vault item not found.' }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
