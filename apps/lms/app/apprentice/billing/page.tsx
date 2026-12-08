import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import BillingCard, { type BillingSummary } from '@/components/learner/BillingCard';
import { AffirmInvoiceButton } from '@/components/payments/AffirmInvoiceButton';
import { resolveApprenticeProgramSlug } from '@/lib/portal/resolve-apprentice-program';
import { APPRENTICE_PORTAL_CONFIGS } from '@/components/portal/ApprenticePortalShell';
import { resolvePortalPreviewSubject } from '@/lib/admin/portal-preview';
import { AlertTriangle, ArrowLeft, ChevronRight, CreditCard, DollarSign } from 'lucide-react';
import {
  getApprenticeBillingAccess,
  type ApprenticeDashboardInvoice,
} from '@/lib/billing/apprentice-invoice-batch';
import {
  loadLearnerBillingRequirement,
  type LearnerBillingRequirement,
} from '@/lib/billing/learner-billing-requirement';
import {
  deriveTuitionSubscriptionRow,
  mergeTuitionRow,
  type DerivedTuitionRow,
  type TuitionEnrollmentMoney,
} from '@/lib/billing/derive-tuition-account';
import { MandatoryBillingSetup } from '@/components/learner/MandatoryBillingSetup';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const metadata: Metadata = {
  title: 'Billing | Apprentice Portal',
  description: 'Review your tuition schedule, PayPal agreement, and payment status.',
};
export const dynamic = 'force-dynamic';

type SubscriptionRow = {
  payment_status?: string | null;
  weekly_payment_cents?: number | null;
  remaining_balance?: number | null;
  full_tuition_amount?: number | null;
  amount_paid_at_checkout?: number | null;
  next_payment_date?: string | null;
  fully_paid?: boolean | null;
  setup_fee_paid?: boolean | null;
};

type ScheduleRow = {
  amount_cents: number;
  cadence: string;
  next_invoice_date: string;
  status: string;
  provider_status: string;
  provider_subscription_id: string | null;
  provider_approval_url: string | null;
};

/**
 * Dec 7, 2026: learners who pay through QuickBooks invoices have no legacy
 * Stripe-era subscription row. Derive their tuition account from the
 * enrollment + invoice ledger (lib/billing/derive-tuition-account.ts) so
 * the Billing page shows the real account state instead of "No barber
 * tuition account was found".
 */
async function loadDerivedTuitionRow(
  db: Awaited<ReturnType<typeof requireAdminClient>>,
  userId: string,
  programSlug: string,
  program: 'barber' | 'cosmetology',
  invoices: ApprenticeDashboardInvoice[],
): Promise<DerivedTuitionRow | null> {
  const select = 'total_program_fee,balance_remaining,amount_paid,amount_paid_cents,created_at';
  const [byUser, byStudent] = await Promise.all([
    db.from('program_enrollments').select(select).eq('user_id', userId).eq('program_slug', programSlug),
    db.from('program_enrollments').select(select).eq('student_id', userId).eq('program_slug', programSlug),
  ]);
  const rows: Array<TuitionEnrollmentMoney & { created_at?: string | null }> = [
    ...(byUser.data ?? []),
    ...(byStudent.data ?? []),
  ];
  rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  return deriveTuitionSubscriptionRow({
    program,
    enrollment: rows[0] ?? null,
    invoices,
  });
}

function summary(
  program: 'barber' | 'cosmetology',
  sub: SubscriptionRow,
  schedule: ScheduleRow | null,
): BillingSummary {
  const hasSubscription =
    schedule?.status === 'active' &&
    schedule.provider_status === 'active' &&
    Boolean(schedule.provider_subscription_id);
  // Barber subscription money is stored in cents; cosmetology stores dollars.
  // Normalize once at the boundary; BillingCard receives dollar-denominated totals.
  const tuitionDollars = (value: number | null | undefined): number | null =>
    value == null ? null : Number(value) / (program === 'barber' ? 100 : 1);
  return {
    program,
    paymentStatus:
      !sub.fully_paid && !hasSubscription
        ? 'pending_payment_method'
        : schedule?.status === 'active'
          ? 'active'
          : (sub.payment_status ?? 'pending_payment_method'),
    weeklyPaymentCents:
      schedule?.cadence === 'weekly'
        ? Number(schedule.amount_cents)
        : (sub.weekly_payment_cents ?? null),
    remainingBalance: tuitionDollars(sub.remaining_balance),
    fullTuitionAmount: tuitionDollars(sub.full_tuition_amount),
    amountPaidAtCheckout: tuitionDollars(sub.amount_paid_at_checkout),
    nextPaymentDate: schedule?.next_invoice_date ?? sub.next_payment_date ?? null,
    fullyPaid: sub.fully_paid ?? false,
    setupFeePaid: sub.setup_fee_paid ?? false,
    hasSubscription,
  };
}

function BillingFallback({
  portalPath,
  message,
  requirement,
  readOnly,
  invoices,
}: {
  portalPath: string;
  message: string;
  requirement: LearnerBillingRequirement;
  readOnly: boolean;
  invoices: ApprenticeDashboardInvoice[];
}) {
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8">
      <Link
        href={portalPath}
        className="inline-flex items-center gap-2 text-sm text-slate-700 hover:text-slate-950"
      >
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>
      <MandatoryBillingSetup requirement={requirement} readOnly={readOnly} />
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
        <div className="flex gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <h1 className="font-bold text-slate-950">Billing account needs review</h1>
            <p className="mt-1 text-sm text-slate-700">{message}</p>
          </div>
        </div>
      </div>
      <InvoiceLedger invoices={invoices} readOnly={readOnly} />
      <StudentPaymentCard />
    </div>
  );
}

function InvoiceLedger({
  invoices,
  readOnly,
}: {
  invoices: ApprenticeDashboardInvoice[];
  readOnly: boolean;
}) {
  const openStatuses = new Set(['draft', 'open', 'past_due', 'unpaid', 'pending']);
  const open = invoices.filter((invoice) => openStatuses.has(invoice.status.toLowerCase()));
  if (!invoices.length) return null;
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 p-5">
        <h2 className="font-bold text-slate-950">Invoices due</h2>
        <p className="mt-1 text-sm text-slate-600">
          Every QuickBooks invoice and Pay Now link assigned to your account.
        </p>
      </div>
      {open.length ? (
        <div className="divide-y divide-slate-100">
          {open.map((invoice) => (
            <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-4 p-5">
              <div>
                <p className="font-bold text-slate-950">
                  Invoice {invoice.invoiceNumber || 'payment'}
                </p>
                    {invoice.descriptions?.length ? (
                      <p className="text-sm text-slate-700">{invoice.descriptions.join(' · ')}</p>
                    ) : null}
                <p className="mt-1 text-sm text-slate-600">
                  Due {invoice.dueDate || 'now'} · {invoice.status.replace(/_/g, ' ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-3">
                <span className="text-lg font-black text-slate-950">
                  ${(invoice.amountCents / 100).toFixed(2)}
                </span>
                {invoice.paymentUrl && !readOnly ? (
                  <a
                    href={invoice.paymentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-slate-950 px-4 py-2 text-sm font-bold text-white"
                  >
                    Pay now
                  </a>
                ) : null}
                {['open', 'past_due'].includes(invoice.status.toLowerCase()) &&
                invoice.amountCents >= 5_000 &&
                invoice.amountCents <= 3_000_000 ? (
                  <AffirmInvoiceButton billingInvoiceId={invoice.id} disabled={readOnly} />
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="p-5 text-sm font-semibold text-emerald-700">No open invoices.</p>
      )}
      {open.length ? (
        <div className="m-5 rounded-lg border-2 border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <strong>Payment reminder:</strong> Review each invoice due date and payment link. Your
          apprentice portal remains available while billing is resolved.
        </div>
      ) : null}
      {open.length ? (
        <p className="px-5 pb-5 text-xs leading-5 text-slate-600">
          Affirm is a separate financing application. Eligibility, APR, and payment terms are
          determined by Affirm; checking eligibility does not change the invoice amount.
        </p>
      ) : null}
    </section>
  );
}

function SubscriptionBilling({
  billing,
  portalPath,
  previewing,
  invoices,
  requirement,
}: {
  billing: BillingSummary;
  portalPath: string;
  previewing: boolean;
  invoices: ApprenticeDashboardInvoice[];
  requirement: LearnerBillingRequirement;
}) {
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8">
      <Link
        href={portalPath}
        className="inline-flex items-center gap-2 text-sm text-slate-700 hover:text-slate-950"
      >
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>
      <MandatoryBillingSetup requirement={requirement} readOnly={previewing} />
      <BillingCard billing={billing} readOnly={previewing} />
      <InvoiceLedger invoices={invoices} readOnly={previewing} />
    </div>
  );
}

export default async function ApprenticeBillingPage() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;
  const db = await requireAdminClient();
  const subject = await resolvePortalPreviewSubject(db, user?.id);
  if (!subject.userId) redirect('/login?redirect=/apprentice/billing');
  const billingAccess = await getApprenticeBillingAccess(db, subject.userId);
  const billingRequirement = await loadLearnerBillingRequirement(db, subject.userId);
  const programSlug = await resolveApprenticeProgramSlug(db, subject.userId);
  const portalPath =
    (programSlug && APPRENTICE_PORTAL_CONFIGS[programSlug]?.portalPath) || '/apprentice';
  const { data: billingAuthorization, error: authorizationError } = await db
    .from('billing_migration_authorizations')
    .select('billing_schedule_id')
    .eq('user_id', subject.userId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (authorizationError) throw authorizationError;
  const { data: automaticSchedule, error: scheduleError } =
    billingAuthorization?.billing_schedule_id
      ? await db
          .from('billing_schedules')
          .select(
            'amount_cents,cadence,next_invoice_date,status,provider_status,provider_subscription_id,provider_approval_url',
          )
          .eq('id', billingAuthorization.billing_schedule_id)
          .maybeSingle()
      : { data: null, error: null };
  if (scheduleError) throw scheduleError;
  const schedule = automaticSchedule as ScheduleRow | null;

  if (programSlug === 'barber-apprenticeship') {
    const { data, error } = await db
      .from('barber_subscriptions')
      .select(
        'payment_status,weekly_payment_cents,remaining_balance,full_tuition_amount,amount_paid_at_checkout,fully_paid,setup_fee_paid',
      )
      .eq('user_id', subject.userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    const sub = data as SubscriptionRow | null;
    const derived = await loadDerivedTuitionRow(
      db,
      subject.userId,
      'barber-apprenticeship',
      'barber',
      billingAccess.invoices,
    );
    const effectiveSub = sub ? (mergeTuitionRow(sub, derived) as SubscriptionRow) : derived;
    if (!effectiveSub && !schedule)
      return (
        <BillingFallback
          portalPath={portalPath}
          message="No barber tuition account was found. Contact support if you recently enrolled."
          requirement={billingRequirement}
          readOnly={subject.previewing}
          invoices={billingAccess.invoices}
        />
      );
    const billing = summary('barber', effectiveSub || {}, schedule);
    return (
      <SubscriptionBilling
        billing={billing}
        portalPath={portalPath}
        previewing={subject.previewing}
        invoices={billingAccess.invoices}
        requirement={billingRequirement}
      />
    );
  }

  if (programSlug === 'cosmetology-apprenticeship') {
    const { data, error } = await db
      .from('cosmetology_subscriptions')
      .select(
        'payment_status,weekly_payment_cents,remaining_balance,full_tuition_amount,amount_paid_at_checkout,next_payment_date,fully_paid,setup_fee_paid',
      )
      .eq('user_id', subject.userId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    const sub = data as SubscriptionRow | null;
    const derived = await loadDerivedTuitionRow(
      db,
      subject.userId,
      'cosmetology-apprenticeship',
      'cosmetology',
      billingAccess.invoices,
    );
    const effectiveSub = sub ? (mergeTuitionRow(sub, derived) as SubscriptionRow) : derived;
    if (effectiveSub || schedule) {
      const billing = summary('cosmetology', effectiveSub || {}, schedule);
      return (
        <SubscriptionBilling
          billing={billing}
          portalPath={portalPath}
          previewing={subject.previewing}
          invoices={billingAccess.invoices}
          requirement={billingRequirement}
        />
      );
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8">
      <Link
        href={portalPath}
        className="inline-flex items-center gap-2 text-sm text-slate-700 hover:text-slate-950"
      >
        <ArrowLeft className="h-4 w-4" /> Back to dashboard
      </Link>
      <MandatoryBillingSetup requirement={billingRequirement} readOnly={subject.previewing} />
      <InvoiceLedger invoices={billingAccess.invoices} readOnly={subject.previewing} />
      <StudentPaymentCard />
    </div>
  );
}

function StudentPaymentCard() {
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-slate-200 p-5">
        <CreditCard className="h-5 w-5 text-brand-blue-600" />
        <h2 className="font-semibold text-slate-950">Payment & Billing</h2>
      </div>
      <div className="space-y-3 p-5">
        <p className="text-sm text-slate-700">
          Manage the recurring-payment release, PayPal agreement, and payment history.
        </p>
        <Link
          href="/lms/documents#billing-authorization"
          className="flex items-center justify-between rounded-lg bg-brand-blue-50 p-4 hover:bg-brand-blue-100"
        >
          <span className="flex items-center gap-3">
            <CreditCard className="h-5 w-5 text-brand-blue-700" />
            <span>
              <span className="block font-medium text-slate-950">
                Payment authorization & PayPal setup
              </span>
              <span className="text-xs text-slate-600">
                Complete the signed release and provider approval steps
              </span>
            </span>
          </span>
          <ChevronRight className="h-5 w-5 text-slate-400" />
        </Link>
        <Link
          href="/billing"
          className="flex items-center justify-between rounded-lg bg-slate-50 p-4 hover:bg-slate-100"
        >
          <span className="flex items-center gap-3">
            <DollarSign className="h-5 w-5" />
            <span>
              <span className="block font-medium text-slate-950">Payment History</span>
              <span className="text-xs text-slate-600">View payments and receipts</span>
            </span>
          </span>
          <ChevronRight className="h-5 w-5 text-slate-400" />
        </Link>
        <Link
          href="/lms/documents#required-documents"
          className="flex items-center justify-between rounded-lg bg-brand-blue-50 p-4 hover:bg-brand-blue-100"
        >
          <span className="flex items-center gap-3">
            <CreditCard className="h-5 w-5 text-brand-blue-700" />
            <span>
              <span className="block font-medium text-slate-950">Billing documents</span>
              <span className="text-xs text-slate-600">
                Review authorization status and required action
              </span>
            </span>
          </span>
          <ChevronRight className="h-5 w-5 text-slate-400" />
        </Link>
      </div>
    </div>
  );
}
