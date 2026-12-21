import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { loadSceneReview, saveSceneReview, SceneReviewError } from '@/lib/ultimate-course-builder/worker/scene-media-review';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };

async function review(request: NextRequest) {
  const actor = await apiRequireAdmin(request);
  if (actor.error) return actor.error;
  const runId = request.nextUrl.searchParams.get('runId');
  if (!runId || !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(runId)) {
    return NextResponse.json({ error: 'Select a saved media request.' }, { status: 400, headers });
  }
  try {
    const db = await requireAdminClient();
    if (request.method === 'GET') {
      return NextResponse.json(await loadSceneReview(db, actor.id, runId), { headers });
    }
    const body = request.headers.get('content-type')?.split(';')[0] === 'application/json'
      ? await request.json().catch(() => null) : null;
    if (!body || body.confirmed !== true) {
      return NextResponse.json({ error: 'Confirm the footage review.' }, { status: 400, headers });
    }
    return NextResponse.json(await saveSceneReview(db, actor.id, runId, body), { headers });
  } catch (error) {
    if (error instanceof SceneReviewError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers });
    }
    return NextResponse.json({ error: 'Could not verify scene data. Reload before retrying.' }, { status: 503, headers });
  }
}

export { review as GET, review as POST };
