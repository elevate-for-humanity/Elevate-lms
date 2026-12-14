import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { logger } from '@/lib/logger';

export async function POST(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const limited = await applyRateLimit(request, 'strict', { key: 'host-shop-review:' + auth.id });
  if (limited) return limited;

  const body = await request.json().catch(() => null);
  const reason = typeof body?.reject_reason === 'string' ? body.reject_reason.trim() : '';
  if (!body || typeof body.queue_item_id !== 'string' ||
      !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.queue_item_id) ||
      !['approve', 'reject'].includes(body.action) ||
      (body.action === 'approve' && body.evidence_checked !== true) ||
      (body.action === 'reject' && (!reason || reason.length > 2000))) {
    return NextResponse.json({ error: 'Confirm evidence review or give a rejection reason.' }, { status: 400 });
  }

  const db = await requireAdminClient();
  const { data, error } = await db.rpc('resolve_host_shop_review', {
    p_queue: body.queue_item_id,
    p_actor: auth.id,
    p_action: body.action,
    p_reason: body.action === 'reject' ? reason : null,
    p_checked: body.evidence_checked === true,
  });
  if (error || !data) {
    logger.error('[host-shop] staff review failed', undefined, { code: error?.code, queue: body.queue_item_id });
    const conflict = ['P0001', 'P0002', 'P0003'].includes(error?.code ?? '');
    return NextResponse.json({
      error: conflict ? 'Check the current assignment, application, owner and required documents before deciding.' : 'Host Shop review could not be saved.',
    }, { status: conflict ? 409 : 500 });
  }
  return NextResponse.json({ success: true, applicationId: data, action: body.action });
}
