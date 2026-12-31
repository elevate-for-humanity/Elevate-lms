import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  DEMO_GOAL_MAX_LENGTH,
  demoSubmitFailed,
  hashDemoIp,
  submitDemoJob,
} from '@/lib/invicta/demo-jobs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/apps/invicta/demo/jobs — the homepage demo's real
 * intake (owner correction, Dec 31, 2026: "if they type it it
 * sends it — it actually does the job").
 *
 * No session: the goal is admitted through the engine's canonical
 * intake under the platform demo fixture (see
 * lib/invicta/demo-jobs.ts for the fixture, the bounds, and the
 * claim-token design). The response carries the run id and the
 * one-time claim token the visitor's browser keeps — that token
 * is the visitor's hold on their job for the feed, the preview,
 * and the claim into their own account at conversion.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { goal?: unknown; claimToken?: unknown }
    | null;
  const goal = typeof body?.goal === 'string' ? body.goal : '';
  const claimToken =
    typeof body?.claimToken === 'string' && body.claimToken.length <= 200
      ? body.claimToken
      : null;
  if (!goal.trim()) {
    return NextResponse.json(
      { error: 'Describe the job you want Invicta to run.' },
      { status: 400 },
    );
  }
  if (goal.length > DEMO_GOAL_MAX_LENGTH) {
    return NextResponse.json(
      { error: `Keep the demo goal under ${DEMO_GOAL_MAX_LENGTH} characters — the trial takes goals of any size.` },
      { status: 400 },
    );
  }

  const forwardedFor = request.headers.get('x-forwarded-for') ?? '';
  const ip =
    forwardedFor.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';

  const db = await requireAdminClient();
  const result = await submitDemoJob(db, {
    goal,
    ipHash: hashDemoIp(ip),
    claimToken,
  });
  if (demoSubmitFailed(result)) {
    return NextResponse.json(
      { error: result.error, code: result.code },
      { status: result.status },
    );
  }
  return NextResponse.json(
    {
      runId: result.runId,
      claimToken: result.claimToken,
      goal: result.goal,
      resumed: result.resumed,
      status: 'running',
    },
    { status: result.resumed ? 200 : 201 },
  );
}
