import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { deleteInvictaSchedule, setInvictaScheduleEnabled } from '@/lib/invicta/schedules';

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
 * PATCH /api/apps/invicta/schedules/[id]  { enabled: boolean }
 *
 * Pause or resume one of the customer's own schedules. Pausing never
 * deletes the firing ledger (invicta_schedule_runs keeps its rows).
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
  if (typeof payload.enabled !== 'boolean') {
    return NextResponse.json({ error: 'Enabled must be true or false.' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const schedule = await setInvictaScheduleEnabled(db, user.id, id, payload.enabled);
  if (!schedule) {
    return NextResponse.json({ error: 'Schedule not found.' }, { status: 404 });
  }
  return NextResponse.json({ schedule });
}

/**
 * DELETE /api/apps/invicta/schedules/[id]
 *
 * Remove one of the customer's own schedules.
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

  const deleted = await deleteInvictaSchedule(db, user.id, id);
  if (!deleted) {
    return NextResponse.json({ error: 'Schedule not found.' }, { status: 404 });
  }
  return NextResponse.json({ deleted: true });
}
