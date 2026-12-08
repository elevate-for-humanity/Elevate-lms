/**
 * POST /api/admin/programs/[programId]/auto-generate-course — RETIRED
 * (Item 6, Course Builder consolidation). This endpoint ran the parallel
 * Course Factory path outside the ultimate durable queue. The one canonical
 * builder path is /api/admin/ultimate-course-builder, driven via
 * lib/course-builder/canonical-service.mjs. See
 * lib/course-builder/canonical-registry.mjs (family: program-generation).
 */
import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ programId: string }> },
) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const { programId } = await params;
  if (!programId) {
    return NextResponse.json({ error: 'programId is required' }, { status: 400 });
  }

  return NextResponse.json(
    {
      error: 'RETIRED_COURSE_BUILDER_ENTRY_POINT',
      canonical: '/api/admin/ultimate-course-builder',
    },
    { status: 410 },
  );
}
