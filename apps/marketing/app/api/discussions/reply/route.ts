// Program discussion reply (shell audit M1, 2026-12-12).
// Signed-in, enrolled students only; inserts into program_discussion_replies.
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
  const content = clean(body?.content, 4000);
  if (!UUID.test(threadId) || !content) {
    return NextResponse.json({ ok: false, error: 'Write a reply before posting.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Discussions');
  if (!db) return response;

  const { data: thread } = await db
    .from('program_discussions')
    .select('id, program_id')
    .eq('id', threadId)
    .maybeSingle();
  if (!thread) return NextResponse.json({ ok: false, error: 'That discussion no longer exists.' }, { status: 404 });

  if (thread.program_id) {
    const { count } = await db
      .from('program_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('program_id', thread.program_id)
      .eq('user_id', user.id);
    const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
    const staff = ['admin', 'super_admin', 'staff', 'org_admin', 'instructor'].includes(profile?.role ?? '');
    if (!staff && (count ?? 0) === 0) {
      return NextResponse.json({ ok: false, error: 'Only enrolled students can reply in this discussion.' }, { status: 403 });
    }
  }

  const { data: reply, error } = await db
    .from('program_discussion_replies')
    .insert({ thread_id: threadId, author_id: user.id, content, likes: 0 })
    .select('id, created_at')
    .single();
  if (error || !reply) {
    logger.error('[discussions/reply] insert failed', { code: error?.code, message: error?.message });
    return NextResponse.json({ ok: false, error: 'Your reply could not be saved. Please try again.' }, { status: 503 });
  }

  return NextResponse.json({ ok: true, reply }, { status: 201 });
}
