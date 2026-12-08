import type { ApprenticeDashboardInvoice } from './apprentice-invoice-batch';

/**
 * Derived tuition account for beauty apprentices whose payments run through
 * QuickBooks invoices.
 *
 * Dec 7, 2026 root cause: the apprentice Billing page read ONLY the legacy
 * `barber_subscriptions` / `cosmetology_subscriptions` tables, which are
 * written by the old Stripe checkout flow. Learners who pay through
 * QuickBooks invoices (Rebecca Sebree — $4,980 paid in full; Angel
 * Damian-Martinez — $600 deposit + $84.23 weekly invoices) have no row
 * there, so the page claimed "No barber tuition account was found", and
 * Brylee Hughes's row exists with every money column NULL, rendering blank
 * totals and "Enrollment Deposit Paid — Not paid" despite her $600.
 *
 * This derives the same summary from the records that actually hold the
 * money: the program enrollment (total / balance / amount paid) and the
 * learner's paid QuickBooks invoices in `billing_invoices`. It never writes
 * anything; provisioning real schedule/authorization rows remains an admin
 * action.
 */

export type TuitionEnrollmentMoney = {
  total_program_fee?: number | null;
  balance_remaining?: number | null;
  amount_paid?: number | null;
  amount_paid_cents?: number | null;
};

export type DerivedTuitionRow = {
  payment_status: string;
  weekly_payment_cents: number | null;
  /** Stored in the program's subscription units: cents for barber, dollars for cosmetology. */
  remaining_balance: number | null;
  full_tuition_amount: number | null;
  amount_paid_at_checkout: number | null;
  fully_paid: boolean;
  setup_fee_paid: boolean;
};

const DEFAULT_DEPOSIT_DOLLARS = 600;

function dollars(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The recurring weekly amount evidenced by the invoice ledger: the most
 * frequent non-deposit invoice amount (ties broken by most recent). */
export function deriveWeeklyPaymentCents(
  invoices: ApprenticeDashboardInvoice[],
  depositDollars: number = DEFAULT_DEPOSIT_DOLLARS,
): number | null {
  const depositCents = Math.round(depositDollars * 100);
  const candidates = invoices.filter(
    (invoice) => invoice.amountCents > 0 && invoice.amountCents !== depositCents,
  );
  if (!candidates.length) return null;
  const counts = new Map<number, { count: number; latest: string }>();
  for (const invoice of candidates) {
    const entry = counts.get(invoice.amountCents) || { count: 0, latest: '' };
    entry.count += 1;
    const stamp = invoice.createdAt || '';
    if (stamp > entry.latest) entry.latest = stamp;
    counts.set(invoice.amountCents, entry);
  }
  let best: { amount: number; count: number; latest: string } | null = null;
  for (const [amount, entry] of counts) {
    if (
      !best ||
      entry.count > best.count ||
      (entry.count === best.count && entry.latest > best.latest)
    ) {
      best = { amount, count: entry.count, latest: entry.latest };
    }
  }
  return best?.amount ?? null;
}

export function deriveTuitionSubscriptionRow(input: {
  program: 'barber' | 'cosmetology';
  enrollment: TuitionEnrollmentMoney | null;
  invoices: ApprenticeDashboardInvoice[];
  depositDollars?: number;
}): DerivedTuitionRow | null {
  const depositDollars = input.depositDollars ?? DEFAULT_DEPOSIT_DOLLARS;
  const enrollment = input.enrollment;
  const paidInvoicesDollars =
    input.invoices
      .filter((invoice) => invoice.status.toLowerCase() === 'paid')
      .reduce((sum, invoice) => sum + invoice.amountCents, 0) / 100;

  const totalDollars = dollars(enrollment?.total_program_fee);
  const enrollmentPaid = Math.max(
    dollars(enrollment?.amount_paid) ?? 0,
    (dollars(enrollment?.amount_paid_cents) ?? 0) / 100,
  );
  const paidDollars = Math.max(enrollmentPaid, paidInvoicesDollars);
  const balanceDollars = dollars(enrollment?.balance_remaining);
  const remainingDollars =
    balanceDollars !== null
      ? balanceDollars
      : totalDollars !== null
        ? Math.max(totalDollars - paidDollars, 0)
        : null;

  // No evidence of an account at all — the caller keeps its honest fallback.
  if (totalDollars === null && paidDollars <= 0 && !input.invoices.length) return null;

  const fullyPaid =
    (remainingDollars === 0 && (totalDollars ?? 0) > 0) ||
    (totalDollars !== null && totalDollars > 0 && paidDollars >= totalDollars);
  const toStorageUnits = (value: number | null): number | null =>
    value === null ? null : input.program === 'barber' ? Math.round(value * 100) : value;

  return {
    payment_status: fullyPaid ? 'paid_in_full' : 'active',
    weekly_payment_cents: deriveWeeklyPaymentCents(input.invoices, depositDollars),
    remaining_balance: toStorageUnits(fullyPaid ? 0 : remainingDollars),
    full_tuition_amount: toStorageUnits(totalDollars),
    amount_paid_at_checkout: toStorageUnits(Math.min(paidDollars, depositDollars)),
    fully_paid: fullyPaid,
    setup_fee_paid: paidDollars >= depositDollars,
  };
}

/** Fill a subscription row's missing money fields from the derived row
 * (Brylee Hughes: the row exists but every money column is NULL). */
export function mergeTuitionRow<T extends Record<string, unknown>>(
  sub: T,
  derived: DerivedTuitionRow | null,
): T {
  if (!derived) return sub;
  const merged: Record<string, unknown> = { ...sub };
  for (const key of [
    'remaining_balance',
    'full_tuition_amount',
    'amount_paid_at_checkout',
    'weekly_payment_cents',
  ] as const) {
    if (merged[key] === null || merged[key] === undefined) merged[key] = derived[key];
  }
  merged.fully_paid = Boolean(merged.fully_paid) || derived.fully_paid;
  merged.setup_fee_paid = Boolean(merged.setup_fee_paid) || derived.setup_fee_paid;
  if (derived.fully_paid) merged.payment_status = 'paid_in_full';
  return merged as T;
}
