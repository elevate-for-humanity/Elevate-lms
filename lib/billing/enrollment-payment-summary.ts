/** Numeric tuition summary from the server-owned initial invoice snapshot. */
export function initialTuitionPaymentSummary(paidCents: unknown, tuitionCents: unknown) {
  const paid = Number(paidCents);
  const tuition = Number(tuitionCents);
  // A paid deposit does not prove that all tuition is paid. Legacy invoices
  // without a total remain unresolved instead of inventing a zero balance.
  if (!Number.isSafeInteger(paid) || paid <= 0 || !Number.isSafeInteger(tuition) || tuition <= 0) {
    return {};
  }
  return {
    total_program_fee: tuition / 100,
    amount_paid: paid / 100,
    balance_remaining: Math.max(0, tuition - paid) / 100,
  };
}
