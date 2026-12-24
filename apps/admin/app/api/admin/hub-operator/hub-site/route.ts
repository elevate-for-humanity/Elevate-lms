import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { provisionHubSite } from '@/lib/hub-operator/hub-site';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Provision/refresh and publish the hub's own tenant site. The operator
 * runs it for himself under the hub_promotion grant (NDA-signed); a grant
 * admin may run it for a named operator. Publication goes through the
 * platform's validated publication RPC inside provisionHubSite.
 */
export async function POST(request: NextRequest) {
  const guarded = await guardOperatorApi(request, { moduleKey: 'hub_promotion' });
  if ('error' in guarded) return guarded.error;
  const body = await request.json().catch(() => ({}));
  const requested = typeof body?.operatorUserId === 'string' ? body.operatorUserId : '';
  const operatorUserId = requested && guarded.ctx.isGrantAdmin ? requested : guarded.ctx.userId;
  try {
    const result = await provisionHubSite(guarded.ctx.db, operatorUserId);
    return NextResponse.json(result);
  } catch (caught) {
    return NextResponse.json(
      { error: caught instanceof Error ? caught.message : 'The hub website could not be provisioned.' },
      { status: 503 },
    );
  }
}
