import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  deleteInvictaMemory,
  isInvictaMemoryKind,
  updateInvictaMemory,
  MAX_MEMORY_BODY_LENGTH,
  MAX_MEMORY_TITLE_LENGTH,
  type InvictaMemoryInput,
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
 * PATCH /api/apps/invicta/memory/[id]  { kind?, title?, body?, pinned? }
 *
 * Edit one of the customer's own memories. A memory that is not theirs
 * is indistinguishable from one that does not exist (404).
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;
  const { id } = await params;

  const payload = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Partial<InvictaMemoryInput> = {};
  try {
    if (payload.kind !== undefined) {
      if (!isInvictaMemoryKind(payload.kind)) {
        throw new Error('Memory kind must be fact, preference, project, or instruction.');
      }
      patch.kind = payload.kind;
    }
    if (payload.title !== undefined) {
      const title = typeof payload.title === 'string' ? payload.title.trim() : '';
      if (!title) throw new Error('A memory needs a title.');
      if (title.length > MAX_MEMORY_TITLE_LENGTH) {
        throw new Error(`Memory title is too long (max ${MAX_MEMORY_TITLE_LENGTH} characters).`);
      }
      patch.title = title;
    }
    if (payload.body !== undefined) {
      const body = typeof payload.body === 'string' ? payload.body.trim() : '';
      if (!body) throw new Error('A memory needs some content.');
      if (body.length > MAX_MEMORY_BODY_LENGTH) {
        throw new Error(`Memory content is too long (max ${MAX_MEMORY_BODY_LENGTH} characters).`);
      }
      patch.body = body;
    }
    if (payload.pinned !== undefined) {
      if (typeof payload.pinned !== 'boolean') throw new Error('Pinned must be true or false.');
      patch.pinned = payload.pinned;
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'That memory could not be updated.' },
      { status: 400 },
    );
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const memory = await updateInvictaMemory(db, user.id, id, patch);
  if (!memory) {
    return NextResponse.json({ error: 'Memory not found.' }, { status: 404 });
  }
  return NextResponse.json({ memory });
}

/**
 * DELETE /api/apps/invicta/memory/[id]
 *
 * Forget one of the customer's own memories, completely.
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

  const deleted = await deleteInvictaMemory(db, user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'Memory not found.' }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
