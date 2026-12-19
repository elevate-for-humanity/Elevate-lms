'use client';
import { buildReturnReview, type FederalCalculation } from '@/lib/tax-software/review';

const money = (value: number) =>
  `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Full-return review before signing: every Form 1040 line amount, the forms
 * included, and the refund / amount-owed result — not just an estimate.
 * The printable copy is the packet download in the completion panel.
 */
export function ReturnReviewPanel({
  calculation,
  forms,
}: {
  calculation: FederalCalculation | null;
  forms: { code: string; name: string }[];
}) {
  if (!calculation) {
    return (
      <section className="mt-10" aria-labelledby="return-review-heading">
        <h2 id="return-review-heading" className="text-2xl font-bold">
          Review your full return
        </h2>
        <p className="mt-3 text-slate-600">
          Calculate your return to see every Form 1040 line amount here before
          you sign. Reviewing an estimate is not the same as reviewing your
          return — check each line against your documents.
        </p>
      </section>
    );
  }
  const review = buildReturnReview(calculation);
  return (
    <section className="mt-10" aria-labelledby="return-review-heading">
      <h2 id="return-review-heading" className="text-2xl font-bold">
        Review your full return
      </h2>
      <p className="mt-3 text-slate-600">
        {review.taxYear} federal return · {review.filingStatus.replaceAll('_', ' ')}.
        Check every line against your W-2s, 1099s and records before signing.
        State returns are not included in this calculation.
      </p>
      <div className="mt-5 rounded-lg border border-sky-200 bg-sky-50 p-4" role="status">
        <p className="font-semibold">
          {review.outcome === 'amount_owed'
            ? `Amount you owe: ${money(review.amountOwed)}`
            : review.outcome === 'refund'
              ? `Refund: ${money(review.refundAmount)}`
              : 'No refund and no amount owed on this calculation.'}
        </p>
        <p className="mt-1 text-sm text-slate-700">
          Total income {money(review.totalIncome)} · Adjusted gross income{' '}
          {money(review.adjustedGrossIncome)} · Taxable income{' '}
          {money(review.taxableIncome)} · Total tax {money(review.totalTax)} ·
          Total payments {money(review.totalPayments)}
        </p>
      </div>
      <h3 className="mt-6 text-lg font-bold">Forms included</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
        {forms.map((form) => (
          <li key={form.code}>
            <span className="font-semibold">{form.code}</span> — {form.name}
          </li>
        ))}
      </ul>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Form 1040 line amounts for review</caption>
          <thead>
            <tr className="border-b border-slate-200">
              <th scope="col" className="py-2 pr-4">
                Line
              </th>
              <th scope="col" className="py-2 pr-4">
                Description
              </th>
              <th scope="col" className="py-2 text-right">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {review.lines.map((entry) => (
              <tr key={entry.line} className="border-b border-slate-100">
                <th scope="row" className="py-2 pr-4 font-semibold">
                  {entry.line}
                </th>
                <td className="py-2 pr-4">{entry.label}</td>
                <td className="py-2 text-right">{money(entry.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-4 text-sm text-slate-600">
        If any line is wrong, correct the source form above, recalculate, and
        review again. Changing the return after signing requires signing again.
      </p>
    </section>
  );
}
