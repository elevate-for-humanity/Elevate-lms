import { LATE_FEE_ITEM_NAME } from './tuition-late-fee-policy';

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
    .select('id,invoice_number,due_at,status,total_cents,payment_url,provider_payload')
    .eq('customer_external_key', `user:${userId}`)
    .in('status', ['open', 'past_due', 'failed'])
    .order('due_at', { ascending: true });
  for (const row of byCustomer.data ?? []) owed.set(row.id, row);
  if (scheduleIds.length) {
    const bySchedule = await db
      .from('billing_invoices')
      .select('id,invoice_number,due_at,status,total_cents,payment_url,provider_payload')
      .in('billing_schedule_id', scheduleIds)
      .in('status', ['open', 'past_due', 'failed'])
      .order('due_at', { ascending: true });
    for (const row of bySchedule.data ?? []) if (!owed.has(row.id)) owed.set(row.id, row);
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
