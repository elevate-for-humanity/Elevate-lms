// pre-auth-registry: exempt — testing-center staff record issuer evidence; no vendor purchase/reassignment API.
import { NextResponse } from 'next/server';
import { apiRequireTestingCenter } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(request: Request, { params }: { params: Promise<{ requestId: string }> }) {
  const limited = await applyRateLimit(request, 'strict'); if (limited) return limited;
  const auth = await apiRequireTestingCenter(request); if (auth.error) return auth.error;
  const body = await request.json().catch(() => null);
  if (!body || typeof body.voucherCode !== 'string' || !body.voucherCode.trim() || body.confirmUnused !== true
    || typeof body.issuerEvidence !== 'string' || !body.issuerEvidence.trim() || !Number.isFinite(Date.parse(body.expiresAt)) || Date.parse(body.expiresAt) <= Date.now()) {
    return NextResponse.json({ error: 'Issuer evidence must confirm the exact recipient, unused voucher and expiry.' }, { status: 400 });
  }
  const { requestId } = await params;
  const db = await requireAdminClient();
  const existing = await db.from('certiport_exam_requests').select('id,user_id,voucher_code,status,selection_id').eq('id', requestId).maybeSingle();
  if (existing.error || !existing.data) return NextResponse.json({ error: 'Exam request not found.' }, { status: 404 });
  if (existing.data.voucher_code) return NextResponse.json({ error: 'An existing voucher assignment cannot be replaced or reassigned here.' }, { status: 409 });
  const result = await db.from('certiport_exam_requests').update({ voucher_code: body.voucherCode.trim(), status: 'voucher_assigned',
    voucher_evidence: { recipient_user_id: existing.data.user_id, unused: true, expires_at: body.expiresAt,
      source: body.issuerEvidence.trim(), verified_by: auth.id, verified_at: new Date().toISOString() } })
    .eq('id', requestId).is('voucher_code', null).select('id').maybeSingle();
  if (result.error || !result.data) return NextResponse.json({ error: 'The assignment was not saved. Recheck the exact exam, enrollment, product and issuer evidence.' }, { status: 422 });
  return NextResponse.json({ success: true, requestId: result.data.id });
}
