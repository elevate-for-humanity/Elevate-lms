import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { updateInvictaGoal } from '@/lib/invicta/hub';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_TITLE_LENGTH = 200;
const MAX_DETAIL_LENGTH = 2000;

const GOAL_STATUSES = ['active', 'achieved', 'archived'] as const;
type GoalStatus = (typeof GOAL_STATUSES)[number];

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

/** True only for a real calendar date in strict YYYY-MM-DD form. */
function isValidDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
  );
}

/**
 * PATCH /api/apps/invicta/goals/[goalId]
 *   { title?, detail?, targetDate?, status?, spaceId? }
 *
 * Updates one of the signed-in customer's own goals. A goal the customer
 * does not own is indistinguishable from a missing one (404); a spaceId
 * the customer does not own is a 400, mirroring goal creation.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ goalId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { goalId } = await params;
  const payload = await request.json().catch(() => ({}));

  const patch: {
    title?: string;
    detail?: string;
    targetDate?: string;
    status?: GoalStatus;
    spaceId?: string;
  } = {};

  if (payload?.title !== undefined) {
    const title = typeof payload.title === 'string' ? payload.title.trim() : '';
    if (!title) {
      return NextResponse.json({ error: 'Goal title is required.' }, { status: 400 });
    }
    if (title.length > MAX_TITLE_LENGTH) {
      return NextResponse.json(
        { error: `Goal title is too long (max ${MAX_TITLE_LENGTH} characters).` },
        { status: 400 },
      );
    }
    patch.title = title;
  }
  if (payload?.detail !== undefined) {
    if (typeof payload.detail !== 'string') {
      return NextResponse.json({ error: 'Goal detail must be a string.' }, { status: 400 });
    }
    if (payload.detail.length > MAX_DETAIL_LENGTH) {
      return NextResponse.json(
        { error: `Goal detail is too long (max ${MAX_DETAIL_LENGTH} characters).` },
        { status: 400 },
      );
    }
    patch.detail = payload.detail;
  }
  if (payload?.targetDate !== undefined && payload?.targetDate !== null) {
    if (typeof payload.targetDate !== 'string' || !isValidDateString(payload.targetDate)) {
      return NextResponse.json(
        { error: 'Goal target date must be a valid date in YYYY-MM-DD form.' },
        { status: 400 },
      );
    }
    patch.targetDate = payload.targetDate;
  }
  if (payload?.status !== undefined) {
    if (!GOAL_STATUSES.includes(payload.status as GoalStatus)) {
      return NextResponse.json(
        { error: 'Goal status must be "active", "achieved", or "archived".' },
        { status: 400 },
      );
    }
    patch.status = payload.status as GoalStatus;
  }
  if (typeof payload?.spaceId === 'string') {
    patch.spaceId = payload.spaceId;
  }

  const db = await requireAdminClient();

  let goal: Awaited<ReturnType<typeof updateInvictaGoal>>;
  try {
    goal = await updateInvictaGoal(db, user.id, goalId, patch);
  } catch (error) {
    if (error instanceof Error && error.message === 'SPACE_NOT_FOUND') {
      return NextResponse.json({ error: 'Space not found.' }, { status: 400 });
    }
    return NextResponse.json({ error: 'The goal could not be updated.' }, { status: 500 });
  }
  if (!goal) {
    return NextResponse.json({ error: 'Goal not found.' }, { status: 404 });
  }
  return NextResponse.json({ goal });
}
