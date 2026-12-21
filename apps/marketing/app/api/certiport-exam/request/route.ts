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
import { getExamDetails, type CertiportExamCode } from '@/lib/partners/certiport';
import { canonicalCertiportCode } from '@/lib/partners/certiport-exam-policy';
import { loadCertiportExamEligibility } from '@/lib/testing/enrollment-exam-loader';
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
  const examCode = canonicalCertiportCode(clean(body?.examCode, 40)) as CertiportExamCode;
  const exam = getExamDetails(examCode);
  const enrollmentId = clean(body?.enrollmentId, 36);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(enrollmentId)) {
    return NextResponse.json({ ok: false, error: 'Select the enrollment for this examination.' }, { status: 400 });
  }
  if (!exam) {
    return NextResponse.json({ ok: false, error: 'Choose a valid Certiport exam.' }, { status: 400 });
  }

  const { db, response } = await requireDb('Certiport exam requests');
  if (!db) return response;

  const eligibility = await loadCertiportExamEligibility(db, user.id, enrollmentId, examCode);
  if (eligibility.ok === false) {
    return NextResponse.json({ ok: false, error: 'The selected exam could not be verified against your enrolled course. Contact the testing team.', reason: 'exam_enrollment_not_verified' }, { status: eligibility.status });
  }
  const enrollment = eligibility.enrollment;

  const { data: existing, error: existingError } = await db
    .from('certiport_exam_requests')
    .select('id, status, exam_code')
    .eq('user_id', user.id)
    .in('status', ['pending', 'paid', 'voucher_assigned'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingError) {
    return NextResponse.json({ ok: false, error: 'Existing examination requests could not be verified.' }, { status: 503 });
  }
  if (existing) {
    return NextResponse.json(
      { ok: false, error: 'You already have an open Certiport exam request. Our team will follow up on that request.', id: existing.id, status: existing.status },
      { status: 409 },
    );
  }

  const { data: profile } = await db.from('profiles').select('full_name, email').eq('id', user.id).maybeSingle();
  const fundingSource = enrollment?.funding_source || 'SELF_PAY';
  const funded = fundingSource !== 'SELF_PAY';

  const fullRow = {
    user_id: user.id,
    exam_code: examCode,
    exam_name: exam.name,
    exam_category: exam.category,
    program_slug: enrollment.program_slug,
    course_id: enrollment.course_id,
    student_name: profile?.full_name ?? null,
    student_email: profile?.email ?? user.email ?? null,
    funding_source: fundingSource,
    status: 'pending',
  };
  const inserted = await db.from('certiport_exam_requests').insert(fullRow).select('id, status').single();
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
      ['Enrollment ID', enrollment.id],
      ['Course ID', enrollment.course_id ?? ''],
      ['Next step', funded ? 'Revalidate enrollment, exact exam and voucher compatibility before assignment.' : 'Revalidate enrollment and exact exam before sending the payment link; assign only after payment and voucher checks.'],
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
