/**
 * POST /api/learner/ellie — student-side Ellie.
 *
 * Ellie (the governed operations executor) answers the signed-in student
 * using ONLY that student's own records. Approval-requiring requests
 * (exam scheduling, certificate issuance) are staged in
 * ellie_pending_actions for staff approval — they never execute from this
 * endpoint. See lib/ellie/student-ellie.ts for the governance contract.
 *
 * The student id comes from the authenticated session. No request field can
 * select another student's records.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/requireAuth';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { aiChat } from '@/lib/ai/ai-service';
import {
  handleStudentEllieMessage,
  isStudentEllieSession,
  StudentEllieRecordsUnavailable,
  STUDENT_ELLIE_SESSION_PREFIX,
} from '@/lib/ellie/student-ellie';

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const { user, error: authError } = await requireAuth(request);
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Message is required' }, { status: 400 });
  }
  const message: string = typeof body.message === 'string' ? body.message : '';
  const sessionId: string =
    typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : 'default';

  if (!message.trim()) {
    return NextResponse.json({ error: 'Message is required' }, { status: 400 });
  }

  const db = await requireAdminClient();

  const result = await handleStudentEllieMessage({
    db,
    studentId: user.id,
    message,
    sessionId,
    generateReply: async ({ systemPrompt, contextBlock, message: userMessage }) => {
      try {
        const completion = await aiChat({
          model: 'gpt-4.1-mini',
          messages: [
            { role: 'system', content: `${systemPrompt}\n\n${contextBlock}` },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.4,
          maxTokens: 800,
        });
        return completion.content ?? '';
      } catch {
        return `Here is what I can see on your account right now:\n\n${contextBlock}\n\nThe full assistant is temporarily unavailable, but your records above are current. For anything else, contact your program coordinator.`;
      }
    },
  }).catch(error => {
    if (error instanceof StudentEllieRecordsUnavailable) return null;
    throw error;
  });
  if (!result) return NextResponse.json({ error: 'Your records could not be loaded. Please try again.' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } });

  return NextResponse.json({
    agent: 'ELLIE',
    reply: result.reply,
    pendingActionId: result.pendingActionId,
    stagedAction: result.stagedAction,
    refusedAction: result.refusedAction,
  });
}

/**
 * GET /api/learner/ellie — the student's own staged Ellie requests and their
 * approval status. Filtered by the session user; students can only ever see
 * rows they requested.
 */
export async function GET(request: NextRequest) {
  const { user, error: authError } = await requireAuth(request);
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  const { data, error } = await db
    .from('ellie_pending_actions')
    .select('id, action_type, label, status, created_at, resolved_at, session_id')
    .eq('requested_by', user.id)
    .eq('student_origin_verified', true)
    .like('session_id', 'student:%')
    .order('created_at', { ascending: false })
    .limit(20);

  if (error) {
    return NextResponse.json({ error: 'Could not load your Ellie requests' }, { status: 500 });
  }

  const requests = (data ?? []).filter((row) =>
    isStudentEllieSession((row as { session_id?: string }).session_id),
  );
  return NextResponse.json({
    agent: 'ELLIE',
    sessionPrefix: STUDENT_ELLIE_SESSION_PREFIX,
    requests,
  });
}
