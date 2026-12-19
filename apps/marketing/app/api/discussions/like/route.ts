// Program discussion like (shell audit M1, 2026-12-12).
// Idempotent per user via discussion_likes + increment_discussion_like RPC:
// liking twice never double-counts.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { clean, requireDb, requireUser } from '@/lib/intake/public-request';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;

  const { user, response: authResponse } = await requireUser();
  if (!user) return authResponse;

  const body = await request.json().catch(() => null);
  const threadId = clean(body?.threadId, 60);
  if (!UUID.test(threadId)) {
    return NextResponse.json({ ok: false, error: 'Invalid discussion.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Discussions');
  if (!db) return response;

  const { data, error } = await db.rpc('increment_discussion_like', {
    p_thread_id: threadId,
    p_user_id: user.id,
  });
  if (error) {
    logger.error('[discussions/like] rpc failed', { code: error.code, message: error.message });
    return NextResponse.json({ ok: false, error: 'Your like could not be saved. Please try again.' }, { status: 503 });
  }
  const row = Array.isArray(data) ? data[0] : data;
  return NextResponse.json({ ok: true, likes: row?.likes ?? null, alreadyLiked: row?.already_liked ?? false });
}
