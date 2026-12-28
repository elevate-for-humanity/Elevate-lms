import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  createInvictaMemory,
  listInvictaMemories,
  validateInvictaMemoryInput,
} from '@/lib/invicta/memory';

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
 * GET /api/apps/invicta/memory
 *
 * Everything Invicta remembers about the signed-in customer, across
 * sessions — the customer's to read, exactly as the assistant does.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const memories = await listInvictaMemories(db, user.id);
  return NextResponse.json({ memories });
}

/**
 * POST /api/apps/invicta/memory  { kind, title, body, pinned? }
 *
 * Teach Invicta something once. The write is ledgered in
 * invicta_customer_memory_events by the memory module.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  let input;
  try {
    input = validateInvictaMemoryInput(payload as Record<string, unknown>);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'That memory could not be saved.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();

  const memory = await createInvictaMemory(db, user.id, input, 'customer');
  return NextResponse.json({ memory }, { status: 201 });
}
