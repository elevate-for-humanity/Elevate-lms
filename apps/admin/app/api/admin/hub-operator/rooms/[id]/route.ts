import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { isError, parseRoomPayload } from '@/lib/hub-operator/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guarded = await guardOperatorApi(request, { moduleKey: 'hub_operations' });
  if ('error' in guarded) return guarded.error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const payload = parseRoomPayload(body);
  if (isError(payload)) return NextResponse.json({ error: payload.error }, { status: 400 });
  if (!payload.slug) return NextResponse.json({ error: 'Room name must contain letters or numbers.' }, { status: 400 });
  const { data, error } = await guarded.ctx.db
    .from('hub_rooms')
    .update({ ...payload, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error || !data) {
    const status = error?.code === '23505' ? 409 : error ? 503 : 404;
    return NextResponse.json({ error: status === 409 ? 'A room with that slug already exists.' : status === 404 ? 'Room not found.' : 'The room could not be saved.' }, { status });
  }
  return NextResponse.json({ id: data.id });
}
