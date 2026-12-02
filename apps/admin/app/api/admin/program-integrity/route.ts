import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const { searchParams } = request.nextUrl;
  const parsedLimit = parseInt(searchParams.get('limit') ?? '20', 10);
  const parsedMaxScore = parseInt(searchParams.get('maxScore') ?? searchParams.get('min') ?? '100', 10);
  const parsedOffset = parseInt(searchParams.get('offset') ?? '0', 10);
  const offset = Number.isSafeInteger(parsedOffset) ? Math.max(0, Math.min(parsedOffset, 1_000_000)) : 0;
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 100) : 20;
  const maxScore = Number.isFinite(parsedMaxScore)
    ? Math.min(Math.max(parsedMaxScore, 0), 100)
    : 100;

  const db = await requireAdminClient();

  const { data, error, count } = await db
    .from('program_integrity')
    .select(
      'id, slug, title, status, category, published, is_active, ' +
        'total_lessons, total_modules, active_enrollments, certificates_issued, ' +
        'has_course_row, has_completion_rule, integrity_score, failing_checks',
      { count: 'exact' },
    )
    .lte('integrity_score', maxScore)
    .order('integrity_score', { ascending: true })
    .order('title', { ascending: true })
    .order('id', { ascending: true })
    .range(offset, offset + limit - 1);

  if (error || count === null) {
    logger.warn('[program-integrity] audit query failed', { error });
    return NextResponse.json(
      { error: 'Program integrity data is temporarily unavailable.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return NextResponse.json(
    { programs: data ?? [], source: 'view', total: count },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
