// pre-auth-registry: exempt — insert requires signed-in user (requireUser) and stamps user_id
// Certiport exam request (shell audit M1, 2026-12-12).
// Creates a real certiport_exam_requests row for the signed-in student.
// Funded students: request goes to staff for voucher assignment.
// Self-pay students: request is recorded as pending and staff send the
// QuickBooks/PayPal payment link — this endpoint never invents a checkout
// URL or a paid state (payment collection is the canonical billing lane).
import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { clean, requireDb, requireUser, notifyMailbox } from '@/lib/intake/public-request';
import { CERTIPORT_EXAMS, type CertiportExamCode } from '@/lib/partners/certiport';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;

  const { user, response: authResponse } = await requireUser();
  if (!user) return authResponse;

  const body = await request.json().catch(() => null);
  const examCode = clean(body?.examCode, 40) as CertiportExamCode;
  const exam = CERTIPORT_EXAMS[examCode];
  if (!exam) {
    return NextResponse.json({ ok: false, error: 'Choose a valid Certiport exam.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Certiport exam requests');
  if (!db) return response;

  const { data: existing } = await db
    .from('certiport_exam_requests')
    .select('id, status, exam_code')
    .eq('user_id', user.id)
    .in('status', ['pending', 'paid', 'voucher_assigned'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) {
    return NextResponse.json(
      { ok: false, error: 'You already have an open Certiport exam request. Our team will follow up on that request.', id: existing.id, status: existing.status },
      { status: 409 },
    );
  }

  const [{ data: enrollment }, { data: profile }] = await Promise.all([
    db.from('program_enrollments').select('funding_source, program_slug').eq('user_id', user.id)
      .order('created_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('profiles').select('full_name, email').eq('id', user.id).maybeSingle(),
  ]);
  const fundingSource = enrollment?.funding_source || 'SELF_PAY';
  const funded = fundingSource !== 'SELF_PAY';

  const fullRow = {
    user_id: user.id,
    exam_code: examCode,
    exam_name: exam.name,
    exam_category: exam.category,
    program_slug: enrollment?.program_slug ?? null,
    student_name: profile?.full_name ?? null,
    student_email: profile?.email ?? user.email ?? null,
    funding_source: fundingSource,
    status: 'pending',
  };
  let inserted = await db.from('certiport_exam_requests').insert(fullRow).select('id, status').single();
  if (inserted.error && (inserted.error.code === 'PGRST204' || inserted.error.code === '42703')) {
    // Older table shape (exam_title instead of exam_name, no funding columns).
    inserted = await db.from('certiport_exam_requests')
      .insert({ user_id: user.id, exam_code: examCode, exam_title: exam.name, status: 'pending' })
      .select('id, status').single();
  }
  if (inserted.error || !inserted.data) {
    logger.error('[certiport-exam/request] insert failed', { code: inserted.error?.code, message: inserted.error?.message });
    return NextResponse.json(
      { ok: false, error: `Your exam request could not be saved. Please try again or call ${PLATFORM_DEFAULTS.mainPhone}.` },
      { status: 503 },
    );
  }

  await notifyMailbox({
    to: `support@${PLATFORM_DEFAULTS.canonicalDomain}`,
    subject: `Certiport exam request — ${exam.name} (${funded ? 'funded' : 'self-pay'})`,
    replyTo: profile?.email ?? user.email ?? undefined,
    lines: [
      ['Student', profile?.full_name ?? ''],
      ['Email', profile?.email ?? user.email ?? ''],
      ['Exam', `${exam.name} (${examCode})`],
      ['Funding', fundingSource],
      ['Next step', funded ? 'Assign a voucher.' : 'Send the payment link; do not assign a voucher until paid.'],
      ['Request ID', inserted.data.id],
    ],
  });

  return NextResponse.json(
    {
      ok: true,
      id: inserted.data.id,
      status: 'pending',
      path: funded ? 'funded' : 'self_pay_pending_payment',
      message: funded
        ? 'Your exam request was received. Our team will assign your voucher.'
        : 'Your exam request was received. Our team will email your payment link; your voucher is assigned after payment.',
    },
    { status: 201 },
  );
}
