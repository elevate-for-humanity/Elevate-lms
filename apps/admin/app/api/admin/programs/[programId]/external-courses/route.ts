import { isBlockedExternalTraining } from '@/lib/curriculum/external-training-policy.mjs';
/**
 * /api/admin/programs/[programId]/external-courses
 *
 * GET  — list all external partner training items for a program
 * POST — create a new external partner training item
 */

import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { ExternalCourseSchema, checkExternalCompetency } from '@/lib/admin/external-course-input';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;


export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ programId: string }> },
) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const { programId } = await params;
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;

  const db = await requireAdminClient();
  const { data, error } = await db
    .from('program_external_courses')
    .select('*')
    .eq('program_id', programId)
    .eq('is_active', true)
    .order('sort_order');

  if (error) {
    logger.error('GET external courses error', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const items = (data ?? []).filter((course) => !isBlockedExternalTraining(course));
  return NextResponse.json({ items });
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ programId: string }> },
) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;

  const { programId } = await params;
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const parsed = ExternalCourseSchema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return NextResponse.json({ error: issues }, { status: 422 });
  }

  if (isBlockedExternalTraining(parsed.data)) {
    return NextResponse.json(
      { error: 'This training provider or link is not permitted.' },
      { status: 422 },
    );
  }

  const db = await requireAdminClient();
  const conflict = await checkExternalCompetency(db, parsed.data.competency_area);
  if (conflict) return conflict;

  const { data, error } = await db
    .from('program_external_courses')
    .insert({ ...parsed.data, program_id: programId, created_by: auth.id })
    .select()
    .single();

  if (error) {
    logger.error('POST external course error', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  logger.info('External course created', { programId, title: parsed.data.title, userId: auth.id });
  return NextResponse.json({ item: data }, { status: 201 });
}
