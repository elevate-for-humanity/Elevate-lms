/**
 * AI lane tasks — durable ai_tasks persistence.
 * Previously this served an in-memory orchestrator Map that no caller
 * ever populated: full CRUD over an empty per-process queue, shadowing
 * the real ai_tasks table. Now GET reads ai_tasks and POST creates a
 * real queued row the lane drain (ELLIE/LIZZY/ZORA) will execute.
 * PARIS rows are refused here: PARIS repair work goes through the
 * gated repair lane, not a generic queue insert.
 */
import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { requireAdminClient } from '@/lib/supabase/admin';

const LANES = ['ELLIE', 'LIZZY', 'ZORA'] as const;
const STATUSES = ['queued', 'planning', 'running', 'completed', 'failed', 'blocked', 'awaiting_approval', 'cancelled'];
const COLUMNS = 'id,agent_type,status,title,description,command,tool_name,attempts,error_message,result_json,requested_by,created_at,updated_at,started_at,completed_at';

export async function GET(request: NextRequest) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const { searchParams } = new URL(request.url);
  const agent = searchParams.get('agent')?.toUpperCase();
  const status = searchParams.get('status')?.toLowerCase();
  const limit = Math.min(Math.max(parseInt(searchParams.get('limit') ?? '50', 10) || 50, 1), 100);
  const offset = Math.max(parseInt(searchParams.get('offset') ?? '0', 10) || 0, 0);
  let query = db.from('ai_tasks').select(COLUMNS, { count: 'exact' })
    .order('created_at', { ascending: false }).range(offset, offset + limit - 1);
  if (agent && (LANES as readonly string[]).includes(agent)) query = query.eq('agent_type', agent);
  if (status && STATUSES.includes(status)) query = query.eq('status', status);
  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: 'Failed to list AI tasks' }, { status: 500 });
  return NextResponse.json({ tasks: data ?? [], pagination: { limit, offset, total: count ?? data?.length ?? 0 } });
}

export async function POST(request: NextRequest) {
  const auth = await apiRequireDevStudio(request);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const agent = String(body?.agent ?? '').toUpperCase();
  const command = typeof body?.command === 'string' ? body.command.trim() : '';
  const title = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : command.slice(0, 120);
  if (!(LANES as readonly string[]).includes(agent)) {
    return NextResponse.json({ error: 'agent must be ELLIE, LIZZY, or ZORA (PARIS repair work uses the gated repair lane)' }, { status: 400 });
  }
  if (!command) return NextResponse.json({ error: 'command is required' }, { status: 400 });
  const db = await requireAdminClient();
  if (!db) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
  const { data, error } = await db.from('ai_tasks').insert({
    title,
    description: typeof body?.description === 'string' ? body.description : null,
    command,
    status: 'queued',
    priority: 'medium',
    agent_type: agent,
    requested_by: auth.id,
    created_by: auth.id,
    user_id: auth.id,
    tool_name: typeof body?.toolName === 'string' ? body.toolName : null,
    tool_input: body?.toolInput && typeof body.toolInput === 'object' ? body.toolInput : {},
    requires_approval: false,
    approval_status: 'not_required',
    attempts: 0,
  }).select(COLUMNS).single();
  if (error) return NextResponse.json({ error: 'Failed to create AI task' }, { status: 500 });
  return NextResponse.json({ task: data }, { status: 201 });
}
