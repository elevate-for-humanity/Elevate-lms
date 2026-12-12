import { NextRequest, NextResponse } from 'next/server';
import { apiRequireAdmin } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { approveStoreRefund } from '@/lib/store/store-refund';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Admin approval: executes the provider refund and records the outcome. */
export async function POST(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => null);
  const refundId = typeof body?.refundId === 'string' ? body.refundId.trim() : '';
  if (!refundId) return NextResponse.json({ error: 'Refund ID is required.' }, { status: 400 });

  let db;
  try {
    db = await requireAdminClient();
  } catch {
    return NextResponse.json({ error: 'Refund service is temporarily unavailable.' }, { status: 503 });
  }
  const result = await approveStoreRefund(db, { refundId, adminUserId: auth.userId });
  if (result.ok === false) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({
    ok: true,
    refundId: result.refundId,
    status: result.status,
    providerRefundId: result.providerRefundId,
  });
}
