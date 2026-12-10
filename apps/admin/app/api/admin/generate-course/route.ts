/**
 * POST /api/admin/generate-course — RETIRED (Item 6, Course Builder
 * consolidation). This standalone blueprint generator bypassed the durable
 * builder queue. The one canonical builder path is
 * /api/admin/ultimate-course-builder, driven via
 * lib/course-builder/canonical-service.mjs. See
 * lib/course-builder/canonical-registry.mjs (family: admin-generate-course).
 */
import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  return NextResponse.json(
    {
      error: 'RETIRED_COURSE_BUILDER_ENTRY_POINT',
      canonical: '/api/admin/ultimate-course-builder',
    },
    { status: 410 },
  );
}
