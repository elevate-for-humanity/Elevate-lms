import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { isError, parseServicePayload } from '@/lib/hub-operator/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const guarded = await guardOperatorApi(request, { moduleKey: 'hub_operations' });
  if ('error' in guarded) return guarded.error;
  const body = await request.json().catch(() => ({}));
  const payload = parseServicePayload(body);
  if (isError(payload)) return NextResponse.json({ error: payload.error }, { status: 400 });
  if (!payload.slug) return NextResponse.json({ error: 'Service name must contain letters or numbers.' }, { status: 400 });
  const { data, error } = await guarded.ctx.db
    .from('hub_services')
    .insert(payload)
    .select('id')
    .single();
  if (error || !data) {
    const status = error?.code === '23505' ? 409 : 503;
    return NextResponse.json({ error: status === 409 ? 'A service with that slug already exists.' : 'The service could not be saved.' }, { status });
  }
  return NextResponse.json({ id: data.id }, { status: 201 });
}
