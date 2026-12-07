// pre-auth-registry: exempt - requireProgramHolder enforces the authenticated holder and roster scope.
import { NextResponse } from 'next/server';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { invoicePrefill } from '@/lib/program-holder/invoice-prefill';
import { paymentAddendum } from '@/lib/program-holder/payment-addendum';
import { learnerProfileId } from '@/lib/program-holder/enrollment-identity';
import { isLearnerRosterProfile } from '@/lib/program-holder/roster-eligibility';
import { logger } from '@/lib/logger';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export async function GET() {
  const ctx = await requireProgramHolder({ allowPendingApproval: true });
  const headers = { 'Cache-Control': 'private, no-store' };
  if (ctx.mode !== 'holder')
    return NextResponse.json(
      { error: 'Sign in to your own partner account to prepare an invoice.' },
      { status: 403, headers },
    );
  const [holderRes, studentsRes, schedulesRes, transactionsRes] = await Promise.all([
    ctx.db
      .from('program_holders')
      .select('organization_name,name,features,mou_signed,mou_status')
      .eq('id', ctx.holderId)
      .single(),
    ctx.db
      .from('program_enrollments')
      .select('id,user_id,student_id,full_name,program_id,training_start_date,training_end_date')
      .eq('program_holder_id', ctx.holderId)
      .is('revoked_at', null)
      .in('status', ['active', 'enrolled', 'in_progress', 'confirmed', 'funded', 'completed', 'graduated']),
    ctx.db
      .from('payout_schedules')
      .select(
        'id,enrollment_id,total_payout_cents,increment_1_cents,increment_2_cents,increment_1_status,increment_2_status',
      )
      .eq('program_holder_id', ctx.holderId),
    ctx.db
      .from('program_holder_payout_transactions')
      .select('enrollment_id,status,amount_cents,installment')
      .eq('program_holder_id', ctx.holderId),
  ]);
  const failedQueries = (
    [
      ['holder', holderRes],
      ['students', studentsRes],
      ['schedules', schedulesRes],
      ['transactions', transactionsRes],
    ] as const
  )
    .filter(([, result]) => result.error)
    .map(([name]) => name);
  if (failedQueries.length) {
    // Name the failing query in the log: this used to collapse all four
    // into one blanket 503, so a stall or failure here was undiagnosable.
    logger.error(
      `invoice-options load failed for holder ${ctx.holderId}: ${failedQueries.join(', ')}`,
    );
    return NextResponse.json(
      { error: 'Student or agreement information could not load. Please retry.' },
      { status: 503, headers },
    );
  }
  const holder = holderRes.data;
  // The dropdown used to offer every enrollment row for the holder with
  // no profile check at all, so test/QA accounts on the roster were
  // invoiceable. Route the rows through the same canonical identity and
  // roster-eligibility rules as every other holder people list.
  const enrollmentRows = (studentsRes.data || []).filter((s: { program_id: string }) =>
    ctx.programIds.includes(s.program_id),
  );
  const profileIds = [
    ...new Set(enrollmentRows.map((row: any) => learnerProfileId(row)).filter(Boolean)),
  ] as string[];
  const { data: profiles, error: profilesError } = profileIds.length
    ? await ctx.db.from('profiles').select('id,role,email,full_name').in('id', profileIds)
    : { data: [], error: null };
  if (profilesError)
    return NextResponse.json(
      { error: 'Student accounts could not be verified. Please retry.' },
      { status: 503, headers },
    );
  const eligibleProfileIds = new Set(
    (profiles || []).filter(isLearnerRosterProfile).map((profile: any) => profile.id),
  );
  const eligibleEnrollments = enrollmentRows.filter((row: any) => {
    const id = learnerProfileId(row);
    return id !== null && eligibleProfileIds.has(id);
  });
  // Invoice readiness depends on the MOU actually being signed (plus the payment
  // addendum below, when one exists). Program holders do not pay, so the
  // payment-schedule review flag (features.full_forms_status) must not keep
  // blocking invoices once the MOU is signed.
  let signed =
    holder.mou_signed === true &&
    // 'countersigned' = legacy admin countersign stamp; signed.
    ['signed', 'fully_executed', 'countersigned'].includes(holder.mou_status || 'signed');
  const addendum = paymentAddendum(holder.features, ctx.holderId);
  if (addendum) {
    const acceptance = await ctx.db
      .from('license_agreement_acceptances')
      .select('id')
      .eq('user_id', ctx.user.id)
      .eq('agreement_type', 'program_holder_mou')
      .eq('document_version', addendum.version)
      .maybeSingle();
    if (acceptance.error)
      return NextResponse.json(
        { error: 'Payment addendum signature could not be checked.' },
        { status: 503, headers },
      );
    signed = signed && Boolean(acceptance.data);
  }
  const students = eligibleEnrollments
    .map(
      (student: {
        id: string;
        full_name: string;
        training_start_date: string | null;
        training_end_date: string | null;
      }) => {
        const schedules = (schedulesRes.data || []).filter(
          (s: { enrollment_id: string }) => s.enrollment_id === student.id,
        );
        const transactions = (transactionsRes.data || []).filter(
          (t: { enrollment_id: string }) => t.enrollment_id === student.id,
        );
        const stage = (name: 'start' | 'completion') =>
          schedules.length > 1
            ? {
                amountCents: null,
                source: 'Agreement review required',
                reason: 'Multiple student schedules require reconciliation.',
              }
            : invoicePrefill(holder.features, signed, schedules[0] || null, transactions, name);
        return {
          id: student.id,
          name: student.full_name,
          trainingStart: student.training_start_date?.slice(0, 10) || '',
          trainingEnd: student.training_end_date?.slice(0, 10) || '',
          start: stage('start'),
          completion: stage('completion'),
        };
      },
    );
  return NextResponse.json(
    {
      providerName: holder.organization_name || holder.name || ctx.profile.full_name || '',
      students,
    },
    { headers },
  );
}
