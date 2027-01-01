/**
 * Canonical funding_source values for enrollments (fix program J-04,
 * Dec 30 2026). Production data carried nine spellings — SELF_PAY,
 * self-pay, WIOA_ITA, 'WIOA ITA', … — because boundary writers stored
 * whatever the caller sent, while readers compare literally
 * (.eq('funding_source', 'self_pay')), silently missing most rows.
 *
 * Every writer that takes a funding source from outside the enrollment
 * core (request bodies, CSV imports, fallbacks) passes it through this
 * one function. Canonical form: lowercase snake_case. Known synonyms map
 * to their canonical value; an unrecognized value is still normalized in
 * shape (never silently dropped), so a genuinely new funding path shows
 * up as one consistent spelling instead of five.
 */
const SYNONYMS: Record<string, string> = {
  selfpay: 'self_pay',
  self_pay: 'self_pay',
  self: 'self_pay',
  wioa_ita: 'wioa_ita',
  wioa: 'wioa',
  wrg: 'wrg',
  workforce_ready_grant: 'wrg',
  employer: 'employer',
  scholarship: 'scholarship',
  waived: 'waived',
  pending: 'pending',
};

export function normalizeFundingSource(value: unknown): string | null {
  if (value == null) return null;
  const shaped = String(value).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!shaped) return null;
  return SYNONYMS[shaped] ?? shaped;
}
