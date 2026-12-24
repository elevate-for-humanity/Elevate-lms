import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { loadGrantEvents, loadOperatorGrants, setOperatorGrant } from '@/lib/hub-operator/grants';
import { OPERATOR_MODULE_KEYS } from '@/lib/hub-operator/modules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guarded = await guardOperatorApi(request, { grantAdmin: true });
  if ('error' in guarded) return guarded.error;
  const userId = request.nextUrl.searchParams.get('userId') || guarded.ctx.userId;
  const [grants, events] = await Promise.all([
    loadOperatorGrants(guarded.ctx.db, userId),
    loadGrantEvents(guarded.ctx.db, userId),
  ]);
  return NextResponse.json({ userId, grants, events });
}

export async function POST(request: NextRequest) {
  const guarded = await guardOperatorApi(request, { grantAdmin: true });
  if ('error' in guarded) return guarded.error;
  const body = await request.json().catch(() => ({}));
  const userId = typeof body?.userId === 'string' ? body.userId : '';
  const moduleKey = typeof body?.moduleKey === 'string' ? body.moduleKey : '';
  if (!userId || !OPERATOR_MODULE_KEYS.includes(moduleKey) || typeof body?.granted !== 'boolean')
    return NextResponse.json({ error: 'Choose an operator, a module, and whether it is granted.' }, { status: 400 });
  try {
    await setOperatorGrant(guarded.ctx.db, {
      userId,
      moduleKey,
      granted: body.granted,
      actorUserId: guarded.ctx.userId,
      note: typeof body?.note === 'string' ? body.note.slice(0, 500) : null,
    });
  } catch (caught) {
    return NextResponse.json({ error: caught instanceof Error ? caught.message : 'The grant could not be saved.' }, { status: 503 });
  }
  return NextResponse.json({ userId, moduleKey, granted: body.granted });
}
