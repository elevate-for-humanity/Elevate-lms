type TuitionSchedule = {
  fulfillment_type?: string | null;
  amount_cents: number;
  remaining_invoices?: number | null;
  fulfillment_payload?: { final_installment_cents?: unknown } | null;
};

/** A different final installment is invoiced for the payer to pay manually.
 * A release for the regular installment does not authorize a different debit.
 */
export function separateFinalInvoice(schedule: TuitionSchedule): number | null {
  const final = schedule.fulfillment_payload?.final_installment_cents;
  if (schedule.fulfillment_type !== 'tuition_payment' || final == null) {
    return null;
  }
  if (typeof final !== 'number' || !Number.isSafeInteger(final) || final <= 0) {
    throw new Error('Review the final tuition amount before issuing a payment request.');
  }
  if (final === schedule.amount_cents) return null;
  if (!Number.isSafeInteger(schedule.remaining_invoices) || Number(schedule.remaining_invoices) < 0) {
    throw new Error('A final tuition installment requires a finite remaining invoice count.');
  }
  return final;
}

export function recurringCycleCount(schedule: TuitionSchedule): number {
  const remaining = schedule.remaining_invoices;
  const hasSeparateInvoice = separateFinalInvoice(schedule) !== null;
  if (remaining == null) return 0; // PayPal represents an indefinite plan with zero cycles.
  if (!Number.isSafeInteger(remaining) || remaining < 1) {
    throw new Error('No recurring installments remain. Review the existing billing schedule.');
  }
  if (hasSeparateInvoice && remaining === 1) {
    throw new Error('Only the final payer-initiated invoice remains. No recurring agreement is needed.');
  }
  return hasSeparateInvoice ? remaining - 1 : remaining;
}

export function apprenticeInvoiceAmount(schedule: TuitionSchedule): number {
  const final = separateFinalInvoice(schedule);
  return schedule.remaining_invoices === 1 && final !== null ? final : schedule.amount_cents;
}

/** Either webhook may arrive first: the last regular collection or plan expiry. */
export function expiredTuitionSchedule(schedule: TuitionSchedule & { status?: string }, remaining: number | null | undefined) {
  if (separateFinalInvoice(schedule) === null) return null;
  if (schedule.status === 'canceled') return { status: 'canceled' as const };
  if (remaining === 0 || schedule.status === 'completed') return { status: 'completed' as const };
  if (remaining === 1) return { status: 'active' as const, collection_mode: 'manual_invoice' as const };
  return { status: 'paused' as const }; // Wait for the remaining regular payment receipts.
}
