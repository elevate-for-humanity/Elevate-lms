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
  const result = await db.rpc('assign_verified_exam_voucher', {
    p_request_id: requestId, p_voucher_code: body.voucherCode.trim(),
    p_issuer_evidence: body.issuerEvidence.trim(), p_expires_at: body.expiresAt,
    p_verified_by: auth.id,
  });
  if (result.error || !result.data) {
    const message = result.error?.message;
    if (message === 'EXAM_VALIDATION_NOT_ACTIVE') return NextResponse.json({ error: 'Exam validation is not active.' }, { status: 503 });
    if (message === 'EXAM_VOUCHER_STATUS_INVALID') return NextResponse.json({ error: 'Exam request is not eligible for a new voucher assignment.' }, { status: 409 });
    return NextResponse.json({ error: 'The assignment was not saved. Recheck verified payment or funding approval, exact exam and issuer evidence.' }, { status: 422 });
  }
  return NextResponse.json({ success: true, requestId: result.data });
}
