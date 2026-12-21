/** Durable ai_tasks row read/cancel — replaces in-memory orchestrator. */
import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { requireAdminClient } from '@/lib/supabase/admin';

const COLUMNS = 'id,agent_type,status,title,description,command,tool_name,attempts,error_message,result_json,requested_by,created_at,updated_at,started_at,completed_at';

export async function GET(request: NextRequest, { params }: { params: Promise<{ taskId: string }> }) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  const { taskId } = await params;
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const { data, error } = await db.from('ai_tasks').select(COLUMNS).eq('id', taskId).maybeSingle();
  if (error) return NextResponse.json({ error: 'Failed to read AI task' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Task not found', taskId }, { status: 404 });
  return NextResponse.json({ task: data });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ taskId: string }> }) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  const { taskId } = await params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  // Only cancellation of not-yet-running work is a safe generic write.
  // Status is owned by the lane engine; faking COMPLETED is refused.
  if (body?.cancel !== true && body?.status !== 'cancelled') {
    return NextResponse.json(
      { error: 'Only cancellation is supported; task status is written by the executing lane, not by API callers.' },
      { status: 400 },
    );
  }
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const { data, error } = await db.from('ai_tasks')
    .update({ status: 'cancelled', completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', taskId).in('status', ['queued', 'planning', 'awaiting_approval'])
    .select(COLUMNS).maybeSingle();
  if (error) return NextResponse.json({ error: 'Failed to cancel AI task' }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'Task not found or already running/terminal', taskId }, { status: 409 });
  return NextResponse.json({ task: data });
}
