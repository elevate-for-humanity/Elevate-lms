import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { isError, parseProviderPayload } from '@/lib/hub-operator/validation';
import { syncProviderRelations } from '@/lib/hub-operator/provider-writes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guarded = await guardOperatorApi(request, { moduleKey: 'hub_operations' });
  if ('error' in guarded) return guarded.error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const payload = parseProviderPayload(body);
  if (isError(payload)) return NextResponse.json({ error: payload.error }, { status: 400 });
  const { serviceIds, windows, ...provider } = payload;
  const { data, error } = await guarded.ctx.db
    .from('hub_providers')
    .update({ ...provider, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id')
    .maybeSingle();
  if (error || !data) return NextResponse.json({ error: error ? 'The provider could not be saved.' : 'Provider not found.' }, { status: error ? 503 : 404 });
  try {
    await syncProviderRelations(guarded.ctx.db, id, serviceIds, windows);
  } catch (caught) {
    return NextResponse.json({ error: caught instanceof Error ? caught.message : 'Provider details could not be saved.' }, { status: 400 });
  }
  return NextResponse.json({ id });
}
