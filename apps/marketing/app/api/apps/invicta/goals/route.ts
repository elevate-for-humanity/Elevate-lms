import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { createInvictaGoal, listInvictaGoals } from '@/lib/invicta/hub';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_TITLE_LENGTH = 200;
const MAX_DETAIL_LENGTH = 2000;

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
 * GET /api/apps/invicta/goals
 *
 * The signed-in customer's goals, each with its run progress rollup.
 */
export async function GET() {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const db = await requireAdminClient();

  const goals = await listInvictaGoals(db, user.id);
  return NextResponse.json({ goals });
}

/**
 * POST /api/apps/invicta/goals  { title, detail?, targetDate?, spaceId? }
 *
 * Creates a goal owned by the signed-in customer, optionally inside one
 * of their own spaces. The response is re-read through listInvictaGoals
 * so it carries the same progress shape as GET.
 */
export async function POST(request: NextRequest) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
  if (!title) {
    return NextResponse.json({ error: 'Goal title is required.' }, { status: 400 });
  }
  if (title.length > MAX_TITLE_LENGTH) {
    return NextResponse.json(
      { error: `Goal title is too long (max ${MAX_TITLE_LENGTH} characters).` },
      { status: 400 },
    );
  }
  let detail: string | undefined;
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
    detail = payload.detail;
  }
  let targetDate: string | undefined;
  if (payload?.targetDate !== undefined && payload?.targetDate !== null) {
    if (typeof payload.targetDate !== 'string' || !isValidDateString(payload.targetDate)) {
      return NextResponse.json(
        { error: 'Goal target date must be a valid date in YYYY-MM-DD form.' },
        { status: 400 },
      );
    }
    targetDate = payload.targetDate;
  }
  const spaceId = typeof payload?.spaceId === 'string' ? payload.spaceId : undefined;

  const db = await requireAdminClient();

  let created: Awaited<ReturnType<typeof createInvictaGoal>>;
  try {
    created = await createInvictaGoal(db, user.id, { title, detail, targetDate, spaceId });
  } catch (error) {
    if (error instanceof Error && error.message === 'SPACE_NOT_FOUND') {
      return NextResponse.json({ error: 'Space not found.' }, { status: 400 });
    }
    return NextResponse.json({ error: 'The goal could not be created.' }, { status: 500 });
  }

  const goals = await listInvictaGoals(db, user.id);
  const goal = goals.find((candidate) => candidate.id === created.id) ?? {
    ...created,
    progress: { total: 0, completed: 0 },
  };
  return NextResponse.json({ goal }, { status: 201 });
}
