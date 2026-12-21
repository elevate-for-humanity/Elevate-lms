/**
 * GET /api/evaluation/tasks
 *
 * Task definitions for the AI Evaluation Studio (/evaluation page).
 * Backed by the evaluation_tasks table; the page renders an empty state
 * when no task definitions have been created yet.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return safeError('Sign-in verification is temporarily unavailable', 503);
  }
  const user = verifiedSession.user;
  const authError = verifiedSession.error;
  if (authError || !user) return safeError('Unauthorized', 401);

  const db = await requireAdminClient();
  const { data: profile } = await db
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'super_admin'].includes(profile.role)) {
    return safeError('Forbidden', 403);
  }

  const { data, error } = await db
    .from('evaluation_tasks')
    .select('id, status, version, created_at, updatedat, name, slug, domain, category, objective')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) return safeInternalError(error, 'Failed to load evaluation tasks');

  return NextResponse.json({
    data: (data ?? []).map((t) => ({
      id: t.id,
      name: t.name ?? '',
      slug: t.slug ?? '',
      domain: t.domain ?? '',
      category: t.category ?? '',
      objective: t.objective ?? '',
      status: t.status ?? 'draft',
      createdAt: t.created_at,
    })),
  });
}

async function requireAdmin() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return { error: safeError('Sign-in verification is temporarily unavailable', 503) };
  }
  const user = verifiedSession.user;
  if (verifiedSession.error || !user) return { error: safeError('Unauthorized', 401) };
  const db = await requireAdminClient();
  const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (!profile || !['admin', 'super_admin'].includes(profile.role)) return { error: safeError('Forbidden', 403) };
  return { db, user };
}

const TASK_FIELDS = ['name', 'slug', 'domain', 'category', 'objective', 'description', 'status'] as const;

export async function POST(request: NextRequest) {
  const { db, error } = await requireAdmin();
  if (error || !db) return error;
  const body = await request.json().catch(() => ({}));
  if (!body.name || typeof body.name !== 'string') return safeError('name is required', 400);
  const insert: Record<string, unknown> = { status: 'draft' };
  for (const field of TASK_FIELDS) if (typeof body[field] === 'string') insert[field] = body[field].slice(0, 2000);
  const { data, error: insertError } = await db.from('evaluation_tasks').insert(insert).select('id').single();
  if (insertError) return safeInternalError(insertError, 'Failed to create evaluation task');
  return NextResponse.json({ success: true, id: data.id }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const { db, error } = await requireAdmin();
  if (error || !db) return error;
  const body = await request.json().catch(() => ({}));
  if (!body.id || typeof body.id !== 'string') return safeError('id is required', 400);
  const update: Record<string, unknown> = { updatedat: new Date().toISOString() };
  for (const field of TASK_FIELDS) if (typeof body[field] === 'string') update[field] = body[field].slice(0, 2000);
  const { data, error: updateError } = await db.from('evaluation_tasks')
    .update(update).eq('id', body.id).select('id').maybeSingle();
  if (updateError) return safeInternalError(updateError, 'Failed to update evaluation task');
  if (!data) return safeError('Task not found', 404);
  return NextResponse.json({ success: true, id: data.id });
}
