import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import {
  createInvictaSchedule,
  listInvictaSchedules,
  validateInvictaScheduleInput,
} from '@/lib/invicta/schedules';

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
 * GET /api/apps/invicta/schedules
 *
 * The signed-in customer's standing orders — scheduled goal work,
 * recurring jobs, and digests — with their next firing times.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const schedules = await listInvictaSchedules(db, user.id);
  return NextResponse.json({ schedules });
}

/**
 * POST /api/apps/invicta/schedules
 *   { kind, title, goalId?, prompt?, jobKind?, cadence, firstRunAt }
 *
 * Create a standing order. It fires on the platform's existing cron
 * carrier through lib/invicta/schedules.ts — access, credits, and the
 * customer's schedules permission are all re-checked at firing time,
 * exactly as if the customer pressed the button then.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  let input;
  try {
    input = validateInvictaScheduleInput(payload as Record<string, unknown>);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'That schedule could not be created.' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();

  try {
    const schedule = await createInvictaSchedule(db, user.id, input);
    return NextResponse.json({ schedule }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === 'GOAL_NOT_FOUND') {
      return NextResponse.json({ error: 'Goal not found.' }, { status: 400 });
    }
    throw error;
  }
}
