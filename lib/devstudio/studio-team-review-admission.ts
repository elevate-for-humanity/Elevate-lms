import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { resolveStudioActivityTenantIdForUser } from '@/lib/platform/resolve-tenant-for-user';
import { getOrRunStudioTeamReview, StudioTeamReviewBusy, StudioTeamReviewLimit } from './studio-team-review-run';

/** Both operator endpoints must supply the actor returned by their own Admin guard. */
export async function admitStudioTeamReview(
  req: NextRequest,
  db: SupabaseClient,
  input: {
    actorId: string;
    conversationId?: unknown;
    submissionId?: unknown;
    brief: string;
  },
) {
  const { actorId, submissionId } = input;
  const brief = input.brief
    .trim()
    .replace(/^\/team(?:\s+|$)/i, '')
    .trim();
  if (!brief || brief.length > 8_000) {
    return NextResponse.json(
      { error: 'Enter a team review brief of 1 to 8,000 characters.' },
      { status: 400 },
    );
  }
  if (
    submissionId !== undefined &&
    (typeof submissionId !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(submissionId))
  ) {
    return NextResponse.json({ error: 'Invalid team review submission.' }, { status: 400 });
  }
  if (
    input.conversationId !== undefined &&
    (typeof input.conversationId !== 'string' || !input.conversationId.trim())
  ) {
    return NextResponse.json({ error: 'Invalid team review conversation.' }, { status: 400 });
  }
  const conversationId =
    typeof input.conversationId === 'string' ? input.conversationId.trim() : undefined;
  try {
    if (conversationId) {
      const { data, error } = await db
        .from('studio_conversations')
        .select('id')
        .eq('id', conversationId)
        .eq('user_id', actorId)
        .maybeSingle();
      if (error) return NextResponse.json({ error: 'Conversation lookup failed' }, { status: 503 });
      if (!data) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    const limited = await applyRateLimit(req, 'strict', { key: 'owned-team-review:' + actorId });
    if (limited) return limited;
    return await getOrRunStudioTeamReview(db, {
      actorId,
      organizationId: await resolveStudioActivityTenantIdForUser(actorId),
      conversationId,
      submissionId: typeof submissionId === 'string' ? submissionId : undefined,
      brief,
      signal: req.signal,
    });
  } catch (cause) {
    if (cause instanceof StudioTeamReviewBusy || cause instanceof StudioTeamReviewLimit) {
      return NextResponse.json({ error: cause.message }, { status: 409 });
    }
    return NextResponse.json(
      { error: 'The owned team review could not be confirmed. Check its existing Studio run.' },
      { status: 503 },
    );
  }
}
