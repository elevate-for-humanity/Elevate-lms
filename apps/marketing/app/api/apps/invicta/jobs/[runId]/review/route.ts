import { INVICTA_CUSTOMER_RUN_FILTER } from '@/lib/invicta/customer-run-scope';
import {
  PLAY_REVIEW_EVENT,
  canReviewInvictaRun,
  latestPlayReview,
  recordPlayReview,
  type PlayReviewDecision,
} from '@/lib/invicta/play-review';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET / POST /api/apps/invicta/jobs/[runId]/review
 *
 * The web Studio's approve / reject for a finished job — the same
 * review the Play surface records, through the same append-only
 * ledger (lib/invicta/play-review.ts), with the source recorded as
 * 'web-studio'. A review is a decision record only: it never mutates
 * the run, moves credits, or invents a refund policy (a rejection is
 * the customer's recorded verdict, and any follow-up is a new job,
 * exactly as the customer directs it).
 *
 * Scoping mirrors the run-detail route: the run lookup is by BOTH the
 * run id and the session user's id, so another customer's run is
 * indistinguishable from a missing one (404).
 */

async function resolveCustomer() {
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
    } as const;
  }
  const user = verifiedSession.user;
  if (!user?.id) {
    return {
      response: NextResponse.json({ error: 'Authentication required' }, { status: 401 }),
    } as const;
  }
  return { user: { id: user.id, email: user.email } } as const;
}

async function loadOwnRun(db: Awaited<ReturnType<typeof requireAdminClient>>, runId: string, userId: string) {
  const { data: run, error } = await db
    .from('studio_runs')
    .select('id, status')
    .eq('id', runId)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  if (error) return { error: 'load' as const, run: null };
  return { error: null, run: run as { id: string; status: string } | null };
}

async function readLatestReview(db: Awaited<ReturnType<typeof requireAdminClient>>, runId: string) {
  const { data: rows } = await db
    .from('studio_run_events')
    .select('payload, created_at')
    .eq('run_id', runId)
    .eq('event_type', PLAY_REVIEW_EVENT)
    .order('created_at', { ascending: false })
    .limit(5);
  return latestPlayReview(rows as Array<{ payload: unknown; created_at: unknown }> | null);
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const { runId } = await params;
  const db = await requireAdminClient();

  const { error, run } = await loadOwnRun(db, runId, user.id);
  if (error) {
    return NextResponse.json({ error: 'This studio job could not be loaded.' }, { status: 500 });
  }
  if (!run) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }

  const review = await readLatestReview(db, run.id);
  return NextResponse.json({ review, canReview: canReviewInvictaRun(run.status) });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  const resolved = await resolveCustomer();
  if ('response' in resolved) return resolved.response;
  const { user } = resolved;

  const payload = await request.json().catch(() => ({}));
  const decision = (payload as { decision?: unknown })?.decision;
  if (decision !== 'approved' && decision !== 'rejected') {
    return NextResponse.json({ error: 'Decision must be "approved" or "rejected".' }, { status: 400 });
  }

  const { runId } = await params;
  const db = await requireAdminClient();

  const { error, run } = await loadOwnRun(db, runId, user.id);
  if (error) {
    return NextResponse.json({ error: 'This studio job could not be loaded.' }, { status: 500 });
  }
  if (!run) {
    return NextResponse.json({ error: 'Studio job not found.' }, { status: 404 });
  }
  if (!canReviewInvictaRun(run.status)) {
    return NextResponse.json(
      { error: 'Only a completed job can be reviewed.' },
      { status: 409 },
    );
  }

  const outcome = await recordPlayReview(db, {
    runId: run.id,
    userId: user.id,
    decision: decision as PlayReviewDecision,
    source: 'web-studio',
  });
  const review = await readLatestReview(db, run.id);
  return NextResponse.json({ review, recorded: outcome.recorded, duplicate: outcome.duplicate });
}
