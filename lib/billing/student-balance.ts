import { LATE_FEE_ITEM_NAME } from './tuition-late-fee-policy';
import { isIssuedStudentInvoice } from './invoice-display';

type Database = any;

/**
 * What a student owes, in plain figures — the single breakdown behind the
 * billing-required page and the student's billing page (owner order,
 * Jan 2, 2027: the dashboard must SHOW the student what they owe, late
 * fees included).
 *
 * Amounts come from the platform ledger (billing_invoices). A late fee
 * is a real line on the QuickBooks invoice, so the fee portion of an
 * invoice is read back off the invoice's own lines (provider_payload)
 * and the base amount is the remainder — the two always add up to the
 * invoice total the student is asked to pay.
 */

export interface StudentBalanceInvoice {
  invoiceId: string;
  invoiceNumber: string | null;
  dueAt: string | null;
  status: string;
  baseCents: number;
  lateFeeCents: number;
  totalCents: number;
  isPastDue: boolean;
  paymentUrl: string | null;
}

export interface StudentBalanceBreakdown {
  invoices: StudentBalanceInvoice[];
  /** Base amounts of invoices already past their due date. */
  pastDueCents: number;
  /** Late fees across all open invoices. */
  lateFeeCents: number;
  /** Everything currently owed (open invoices, fees included). */
  totalOwedCents: number;
}

export function lateFeeCentsOnInvoice(providerPayload: unknown): number {
  const payload = providerPayload as { Line?: unknown } | null;
  const lines = Array.isArray(payload?.Line) ? payload.Line : [];
  let cents = 0;
  for (const line of lines as any[]) {
    if (line?.DetailType !== 'SalesItemLineDetail') continue;
    const itemName = line?.SalesItemLineDetail?.ItemRef?.name;
    const isFee =
      itemName === LATE_FEE_ITEM_NAME ||
      (typeof line?.Description === 'string' && line.Description.startsWith('Late fee'));
    if (isFee && Number.isFinite(Number(line?.Amount))) {
      cents += Math.round(Number(line.Amount) * 100);
    }
  }
  return cents;
}

export async function getStudentBalanceBreakdown(
  db: Database,
  userId: string,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<StudentBalanceBreakdown> {
  const { data: scheduleRows } = await db
    .from('billing_schedules')
    .select('id')
    .eq('customer_external_key', `user:${userId}`);
  const scheduleIds = (scheduleRows ?? []).map((row: any) => row.id);

  const owed = new Map<string, any>();
  const byCustomer = await db
    .from('billing_invoices')
    .select('id,invoice_number,due_at,status,total_cents,payment_url,provider_payload,provider,provider_invoice_id')
    .eq('customer_external_key', `user:${userId}`)
    .in('status', ['open', 'past_due', 'failed'])
    .order('due_at', { ascending: true });
  for (const row of byCustomer.data ?? []) owed.set(row.id, row);
  if (scheduleIds.length) {
    const bySchedule = await db
      .from('billing_invoices')
      .select('id,invoice_number,due_at,status,total_cents,payment_url,provider_payload,provider,provider_invoice_id')
      .in('billing_schedule_id', scheduleIds)
      .in('status', ['open', 'past_due', 'failed'])
      .order('due_at', { ascending: true });
    for (const row of bySchedule.data ?? []) if (!owed.has(row.id)) owed.set(row.id, row);
  }
  // A failed QuickBooks draft with no provider invoice never billed
  // anyone (lib/billing/invoice-display.ts, the same rule the dunning
  // engine applies): it is an integration error, not a student debt, and
  // must never be shown as owed. A failed row that DID reach QuickBooks
  // (provider invoice id present) stays counted — that payment failed.
  for (const [id, row] of owed) {
    if (!isIssuedStudentInvoice(row)) owed.delete(id);
  }

  const invoices: StudentBalanceInvoice[] = [...owed.values()].map((row: any) => {
    const totalCents = Number(row.total_cents) || 0;
    const lateFeeCents = Math.min(totalCents, lateFeeCentsOnInvoice(row.provider_payload));
    const dueAt = row.due_at ? String(row.due_at).slice(0, 10) : null;
    return {
      invoiceId: row.id,
      invoiceNumber: row.invoice_number ?? null,
      dueAt,
      status: String(row.status),
      baseCents: totalCents - lateFeeCents,
      lateFeeCents,
      totalCents,
      isPastDue: Boolean(dueAt && dueAt < today),
      paymentUrl: row.payment_url ?? null,
    };
  });

  return {
    invoices,
    pastDueCents: invoices
      .filter((invoice) => invoice.isPastDue)
      .reduce((sum, invoice) => sum + invoice.baseCents, 0),
    lateFeeCents: invoices.reduce((sum, invoice) => sum + invoice.lateFeeCents, 0),
    totalOwedCents: invoices.reduce((sum, invoice) => sum + invoice.totalCents, 0),
  };
}

export type StudentAutopayState = 'active' | 'awaiting_authorization' | 'manual' | 'off';

export interface StudentBillingPlan {
  scheduleId: string;
  amountCents: number;
  cadence: string | null;
  nextInvoiceDate: string | null;
  installmentsTotal: number | null;
  installmentsRemaining: number | null;
  installmentsPaid: number | null;
  totalTuitionCents: number | null;
  remainingTuitionCents: number | null;
  autopay: StudentAutopayState;
}

export interface StudentBillingStatus {
  /** False when the learner has no schedule and no ledger invoices at all
   * (e.g. agency-funded) — dashboards render nothing for them. */
  hasBillingAccount: boolean;
  /** What is owed right now — the exact figures of getStudentBalanceBreakdown. */
  breakdown: StudentBalanceBreakdown;
  /** Sum of the learner's paid ledger invoices. */
  paidCents: number;
  paidInvoiceCount: number;
  /** The tuition plan behind the account, when a schedule carries one. */
  plan: StudentBillingPlan | null;
}

function planNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

/**
 * The full billing state a student's dashboard shows at login (owner
 * order, Jan 2, 2027): what they have paid, that nothing is past due,
 * and the rest of their plan — not only what they owe. The owed figures
 * come from getStudentBalanceBreakdown unchanged; paid totals come from
 * the same ledger, and plan facts (installments, remaining tuition,
 * next invoice date) come from the schedule record itself, so the
 * dashboard can never disagree with the billing pages.
 */
export async function getStudentBillingStatus(
  db: Database,
  userId: string,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<StudentBillingStatus> {
  const breakdown = await getStudentBalanceBreakdown(db, userId, today);

  const { data: scheduleRows } = await db
    .from('billing_schedules')
    .select(
      'id,amount_cents,cadence,next_invoice_date,remaining_invoices,status,collection_mode,provider_status,provider_subscription_id,fulfillment_payload,updated_at',
    )
    .eq('customer_external_key', `user:${userId}`);
  const schedules = [...((scheduleRows ?? []) as any[])].sort((a, b) => {
    const aPlan = a?.fulfillment_payload?.installment_count != null ? 1 : 0;
    const bPlan = b?.fulfillment_payload?.installment_count != null ? 1 : 0;
    if (aPlan !== bPlan) return bPlan - aPlan;
    return String(b?.updated_at || '').localeCompare(String(a?.updated_at || ''));
  });
  const scheduleIds = schedules.map((row) => row.id);

  const paidById = new Map<string, any>();
  const paidByCustomer = await db
    .from('billing_invoices')
    .select('id,total_cents')
    .eq('customer_external_key', `user:${userId}`)
    .eq('status', 'paid');
  for (const row of paidByCustomer.data ?? []) paidById.set(row.id, row);
  if (scheduleIds.length) {
    const paidBySchedule = await db
      .from('billing_invoices')
      .select('id,total_cents')
      .in('billing_schedule_id', scheduleIds)
      .eq('status', 'paid');
    for (const row of paidBySchedule.data ?? []) if (!paidById.has(row.id)) paidById.set(row.id, row);
  }
  const paidRows = [...paidById.values()];
  const paidCents = paidRows.reduce((sum, row) => sum + (Number(row.total_cents) || 0), 0);

  const primary = schedules[0] ?? null;
  let plan: StudentBillingPlan | null = null;
  if (primary) {
    const payload = (primary.fulfillment_payload ?? {}) as Record<string, unknown>;
    const installmentsTotal = planNumber(payload.installment_count);
    const installmentsRemaining =
      primary.remaining_invoices == null ? null : planNumber(primary.remaining_invoices);
    const autopay: StudentAutopayState =
      primary.collection_mode === 'automatic'
        ? primary.provider_status === 'active' && primary.provider_subscription_id
          ? 'active'
          : 'awaiting_authorization'
        : primary.collection_mode === 'manual_invoice'
          ? 'manual'
          : 'off';
    plan = {
      scheduleId: String(primary.id),
      amountCents: Number(primary.amount_cents) || 0,
      cadence: primary.cadence ? String(primary.cadence) : null,
      nextInvoiceDate: primary.next_invoice_date
        ? String(primary.next_invoice_date).slice(0, 10)
        : null,
      installmentsTotal,
      installmentsRemaining,
      installmentsPaid:
        installmentsTotal != null && installmentsRemaining != null
          ? Math.max(0, installmentsTotal - installmentsRemaining)
          : null,
      totalTuitionCents: planNumber(payload.total_tuition_cents),
      remainingTuitionCents: planNumber(payload.remaining_tuition_cents),
      autopay,
    };
  }

  return {
    hasBillingAccount:
      schedules.length > 0 || paidRows.length > 0 || breakdown.invoices.length > 0,
    breakdown,
    paidCents,
    paidInvoiceCount: paidRows.length,
    plan,
  };
}
