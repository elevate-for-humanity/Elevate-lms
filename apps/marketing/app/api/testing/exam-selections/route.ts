// pre-auth-registry: exempt — verified user owns every prepared selection; service RPC rechecks enrollment.
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireUser, requireDb } from '@/lib/intake/public-request';
import { examSelectionIds } from '@/lib/testing/verified-exam-checkout';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const limited = await applyRateLimit(request, 'api'); if (limited) return limited;
  const { user, response } = await requireUser();
  if (!user) {
    if (response?.status === 401) return NextResponse.json({ authenticated: false, needsSignIn: true, options: [] });
    return response ?? NextResponse.json({ error: 'Sign-in verification is unavailable.' }, { status: 503 });
  }
  const { db, response: unavailable } = await requireDb('Exam verification'); if (!db) return unavailable;
  const result = await db.rpc('exam_selection_options', { p_student_id: user.id });
  if (result.error) return NextResponse.json({ error: 'Exam verification is unavailable. Contact the testing team.' }, { status: 503 });
  return NextResponse.json({ options: result.data ?? [], email: user.email ?? '', name: user.user_metadata?.full_name ?? '' });
}
export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'api'); if (limited) return limited;
  const { user, response } = await requireUser(); if (!user) return response;
  const body = await request.json().catch(() => null);
  if (!body || !examSelectionIds([body.targetId]) || (body.enrollmentId != null && !examSelectionIds([body.enrollmentId]))
    || (body.productId != null && !examSelectionIds([body.productId]))) {
    return NextResponse.json({ error: 'Choose an enrollment and exact examination.' }, { status: 400 });
  }
  const { db, response: unavailable } = await requireDb('Exam verification'); if (!db) return unavailable;
  let payerId = user.id;
  if (typeof body.payerEmail === 'string' && body.payerEmail.trim().toLowerCase() !== user.email?.toLowerCase()) {
    const payer = await db.from('profiles').select('id').eq('email', body.payerEmail.trim().toLowerCase()).maybeSingle();
    if (payer.error || !payer.data) return NextResponse.json({ error: 'The group organizer must have a verified Elevate account.' }, { status: 422 });
    payerId = payer.data.id;
  }
  const result = await db.rpc('prepare_exam_selection', {
    p_student_id: user.id, p_target_id: body.targetId, p_enrollment_id: body.enrollmentId ?? null,
    p_product_id: body.productId ?? null, p_payer_id: payerId,
  });
  if (result.error || !result.data) return NextResponse.json({ error: 'This exam could not be verified against your current enrollment. Contact the testing team.' }, { status: 422 });
  return NextResponse.json({ selection: result.data }, { status: 201 });
}
