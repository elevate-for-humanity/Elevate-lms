/**
 * /api/admin/programs/[programId]/courses
 *
 * GET  — list internal courses attached to this program (via program_courses)
 * POST — attach an internal course to this program
 */

import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { z } from 'zod';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { loadProgramCourseLinks } from '@/lib/admin/program-course-links';
import { mapCourseRow, type RawCourseRow } from '@/lib/domain';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const AttachSchema = z.object({
  course_id: z.string().uuid('Must be a valid course UUID'),
  is_required: z.boolean().default(true),
  order_index: z.number().int().min(0).default(0),
});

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
  try {
    const links = await loadProgramCourseLinks(db, programId);
    const items = links.map((link) => ({
      ...link,
      course: link.course ? mapCourseRow(link.course as unknown as RawCourseRow) : null,
    }));
    return NextResponse.json({ items });
  } catch (error) {
    logger.error('GET program courses error', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ programId: string }> },
) {
  const { programId } = await params;
  const auth = await apiRequireAdmin(req);
  if (auth.error) return auth.error;

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });

  const parsed = AttachSchema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    return NextResponse.json({ error: issues }, { status: 422 });
  }

  const db = await requireAdminClient();
  const { data, error } = await db
    .from('program_courses')
    .upsert(
      { program_id: programId, ...parsed.data },
      { onConflict: 'program_id,course_id', ignoreDuplicates: false },
    )
    .select()
    .single();

  if (error) {
    logger.error('POST program course attach error', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  logger.info('Internal course attached to program', {
    programId,
    courseId: parsed.data.course_id,
    userId: auth.id,
  });
  return NextResponse.json({ item: data }, { status: 201 });
}
