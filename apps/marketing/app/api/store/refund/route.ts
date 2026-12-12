import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { requestStoreRefund } from '@/lib/store/store-refund';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Self-serve store refund request: confirmation token (guest) or order owner. */
export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'payment');
  if (limited) return limited;
  const body = await request.json().catch(() => null);
  const orderId = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
  const token = typeof body?.token === 'string' ? body.token.trim() : undefined;
  const reason = typeof body?.reason === 'string' ? body.reason : '';
  const amountCents = Number.isInteger(body?.amountCents) ? body.amountCents : undefined;
  if (!orderId) return NextResponse.json({ error: 'Order is required.' }, { status: 400 });

  const sessionClient = await createClient();
  const verified = await getVerifiedUser(sessionClient);
  const userId = verified.status === 'authenticated' ? verified.user?.id : undefined;
  if (!token && !userId) {
    return NextResponse.json({ error: 'Sign in or use the confirmation link from your receipt to request a refund.' }, { status: 401 });
  }

  let db;
  try {
    db = await requireAdminClient();
  } catch {
    return NextResponse.json({ error: 'Refund service is temporarily unavailable.' }, { status: 503 });
  }
  const result = await requestStoreRefund(db, { orderId, token, userId, reason, amountCents });
  if (result.ok === false) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({
    ok: true,
    refundId: result.refundId,
    amountCents: result.amountCents,
    status: result.status,
    message: 'Your refund request is recorded. Our team will review it and refund to your original payment method if approved.',
  });
}
