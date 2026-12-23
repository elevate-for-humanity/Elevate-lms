/**
 * Partner-issued invoices (Dec 23, 2026).
 *
 * Employers and host shops invoice Elevate for Humanity from their own
 * dashboards. This module is the one place that knows the partner_invoices
 * record: validation, totals, lifecycle transitions, and scoped reads and
 * writes. Employers and host shops are separate partner models — every
 * query is scoped by (partner_kind, partner_id) so an employer only ever
 * sees employer invoices for its own employers.id, and a host shop only
 * its own partners.id rows.
 *
 * Money still moves on the platform's existing rails: Elevate pays a
 * partner invoice through QuickBooks or PayPal, and Admin records that
 * payment (provider + reference) when marking the invoice paid. Partners
 * can create, send, and void their own invoices; only Admin can mark one
 * paid (enforced again in the partner_invoices RLS policies).
 */

export type PartnerKind = 'employer' | 'host_shop';
export type PartnerInvoiceStatus = 'draft' | 'sent' | 'paid' | 'void';
export type PartnerPaymentProvider = 'quickbooks' | 'paypal';

export interface PartnerInvoiceLineItem {
  description: string;
  quantity: number;
  unitAmountCents: number;
}

export interface PartnerInvoice {
  id: string;
  partnerKind: PartnerKind;
  partnerId: string;
  partnerName: string;
  createdBy: string;
  invoiceNumber: string | null;
  lineItems: PartnerInvoiceLineItem[];
  totalCents: number;
  currency: string;
  status: PartnerInvoiceStatus;
  dueAt: string | null;
  sentAt: string | null;
  paidAt: string | null;
  paymentProvider: PartnerPaymentProvider | null;
  paymentReference: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export const PARTNER_INVOICE_STATUS_LABELS: Record<PartnerInvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Sent to Elevate',
  paid: 'Paid',
  void: 'Void',
};

const MAX_LINE_ITEMS = 50;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_QUANTITY = 100000;
const MAX_UNIT_AMOUNT_CENTS = 999999999; // $9,999,999.99 per line

type Database = any;

function rowToInvoice(row: any): PartnerInvoice {
  return {
    id: row.id,
    partnerKind: row.partner_kind,
    partnerId: row.partner_id,
    partnerName: row.partner_name || '',
    createdBy: row.created_by,
    invoiceNumber: row.invoice_number || null,
    lineItems: Array.isArray(row.line_items) ? row.line_items : [],
    totalCents: Number(row.total_cents || 0),
    currency: row.currency || 'USD',
    status: row.status,
    dueAt: row.due_at || null,
    sentAt: row.sent_at || null,
    paidAt: row.paid_at || null,
    paymentProvider: row.payment_provider || null,
    paymentReference: row.payment_reference || null,
    notes: row.notes || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Parse a dollar string ("1250.50") into cents, or return null. */
export function dollarsToCents(value: string): number | null {
  const trimmed = String(value ?? '').trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(trimmed)) return null;
  const cents = Math.round(Number(trimmed) * 100);
  return Number.isFinite(cents) ? cents : null;
}

/**
 * Validate raw line-item input (from a form or JSON body) into canonical
 * line items. Amounts may arrive as `unitAmountCents` (number) or as a
 * dollar string in `unitAmount`. Returns { items } or { error }.
 */
export function parsePartnerLineItems(
  input: unknown,
): { items: PartnerInvoiceLineItem[] } | { error: string } {
  if (!Array.isArray(input) || input.length === 0) {
    return { error: 'Add at least one line item to the invoice.' };
  }
  if (input.length > MAX_LINE_ITEMS) {
    return { error: `An invoice may have at most ${MAX_LINE_ITEMS} line items.` };
  }
  const items: PartnerInvoiceLineItem[] = [];
  for (const raw of input) {
    const description = String((raw as any)?.description ?? '').trim();
    if (description.length < 1 || description.length > MAX_DESCRIPTION_LENGTH) {
      return { error: 'Each line item needs a description.' };
    }
    const quantity = Number((raw as any)?.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return { error: 'Each line item quantity must be a whole number of 1 or more.' };
    }
    let unitAmountCents: number | null = null;
    if ((raw as any)?.unitAmountCents !== undefined && (raw as any)?.unitAmountCents !== null) {
      const cents = Number((raw as any).unitAmountCents);
      unitAmountCents = Number.isInteger(cents) ? cents : null;
    } else if ((raw as any)?.unitAmount !== undefined) {
      unitAmountCents = dollarsToCents(String((raw as any).unitAmount));
    }
    if (unitAmountCents === null || unitAmountCents <= 0 || unitAmountCents > MAX_UNIT_AMOUNT_CENTS) {
      return { error: 'Each line item needs a positive amount.' };
    }
    items.push({ description, quantity, unitAmountCents });
  }
  return { items };
}

export function computePartnerInvoiceTotalCents(items: PartnerInvoiceLineItem[]): number {
  return items.reduce((sum, item) => sum + item.quantity * item.unitAmountCents, 0);
}

export function validateDueDate(value: unknown): { dueAt: string | null } | { error: string } {
  if (value === undefined || value === null || String(value).trim() === '') return { dueAt: null };
  const date = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) {
    return { error: 'Due date must be a valid date.' };
  }
  if (new Date(date).toISOString().slice(0, 10) !== date) {
    return { error: 'Due date must be a valid date.' };
  }
  return { dueAt: date };
}

/** Pure lifecycle rule: which status an action lands in, or null when the action is not allowed. */
export function partnerInvoiceTransition(
  current: PartnerInvoiceStatus,
  action: 'send' | 'void' | 'mark_paid',
): PartnerInvoiceStatus | null {
  if (action === 'send') return current === 'draft' ? 'sent' : null;
  if (action === 'void') return current === 'draft' || current === 'sent' ? 'void' : null;
  if (action === 'mark_paid') return current === 'draft' || current === 'sent' ? 'paid' : null;
  return null;
}

const SELECT =
  'id,partner_kind,partner_id,partner_name,created_by,invoice_number,line_items,total_cents,currency,status,due_at,sent_at,paid_at,payment_provider,payment_reference,notes,created_at,updated_at';

export async function listPartnerInvoices(
  db: Database,
  kind: PartnerKind,
  partnerId: string,
  limit = 50,
): Promise<PartnerInvoice[]> {
  const { data, error } = await db
    .from('partner_invoices')
    .select(SELECT)
    .eq('partner_kind', kind)
    .eq('partner_id', partnerId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Could not load invoices: ${error.message}`);
  return (data || []).map(rowToInvoice);
}

export async function createPartnerInvoice(
  db: Database,
  input: {
    kind: PartnerKind;
    partnerId: string;
    partnerName: string;
    createdBy: string;
    lineItems: PartnerInvoiceLineItem[];
    dueAt: string | null;
    notes: string | null;
  },
): Promise<PartnerInvoice> {
  const { data, error } = await db
    .from('partner_invoices')
    .insert({
      partner_kind: input.kind,
      partner_id: input.partnerId,
      partner_name: input.partnerName,
      created_by: input.createdBy,
      line_items: input.lineItems,
      total_cents: computePartnerInvoiceTotalCents(input.lineItems),
      status: 'draft',
      due_at: input.dueAt,
      notes: input.notes,
    })
    .select(SELECT)
    .single();
  if (error || !data) throw new Error(`Invoice could not be saved: ${error?.message || 'unknown error'}`);
  return rowToInvoice(data);
}

/**
 * Partner-side transition (send / void), scoped to the partner's own
 * record. The status predicate is part of the update filter, so a stale
 * or foreign invoice simply matches nothing.
 */
export async function transitionPartnerInvoice(
  db: Database,
  input: { kind: PartnerKind; partnerId: string; id: string; action: 'send' | 'void' },
): Promise<PartnerInvoice | null> {
  const { data: current, error: readError } = await db
    .from('partner_invoices')
    .select(SELECT)
    .eq('id', input.id)
    .eq('partner_kind', input.kind)
    .eq('partner_id', input.partnerId)
    .maybeSingle();
  if (readError) throw new Error(`Invoice could not load: ${readError.message}`);
  if (!current) return null;
  const next = partnerInvoiceTransition(current.status, input.action);
  if (!next) return null;
  const patch: Record<string, unknown> = { status: next };
  if (input.action === 'send') patch.sent_at = new Date().toISOString();
  const { data, error } = await db
    .from('partner_invoices')
    .update(patch)
    .eq('id', input.id)
    .eq('partner_kind', input.kind)
    .eq('partner_id', input.partnerId)
    .eq('status', current.status)
    .select(SELECT)
    .maybeSingle();
  if (error) throw new Error(`Invoice could not be updated: ${error.message}`);
  return data ? rowToInvoice(data) : null;
}

/**
 * Admin-only: record that Elevate paid this invoice on the QuickBooks or
 * PayPal rails. The provider reference is the QuickBooks bill-payment id
 * or the PayPal transaction id from the actual payment.
 */
export async function markPartnerInvoicePaid(
  db: Database,
  input: { id: string; paymentProvider: PartnerPaymentProvider; paymentReference: string },
): Promise<PartnerInvoice | null> {
  const reference = String(input.paymentReference || '').trim();
  if (!['quickbooks', 'paypal'].includes(input.paymentProvider) || reference.length < 1 || reference.length > 200) {
    throw new Error('A payment provider (QuickBooks or PayPal) and its payment reference are required.');
  }
  const { data: current, error: readError } = await db
    .from('partner_invoices')
    .select(SELECT)
    .eq('id', input.id)
    .maybeSingle();
  if (readError) throw new Error(`Invoice could not load: ${readError.message}`);
  if (!current) return null;
  if (!partnerInvoiceTransition(current.status, 'mark_paid')) return null;
  const { data, error } = await db
    .from('partner_invoices')
    .update({
      status: 'paid',
      paid_at: new Date().toISOString(),
      payment_provider: input.paymentProvider,
      payment_reference: reference,
    })
    .eq('id', input.id)
    .eq('status', current.status)
    .select(SELECT)
    .maybeSingle();
  if (error) throw new Error(`Invoice could not be updated: ${error.message}`);
  return data ? rowToInvoice(data) : null;
}
