import type { StudentBalanceBreakdown } from '@/lib/billing/student-balance';

/**
 * The student's balance, in plain figures (owner order, Jan 2, 2027):
 * what is past due, every late fee, and the total owed — shown on the
 * billing-required page and on the student's billing page so the amount
 * is never a surprise and always matches the invoice.
 */
export function StudentBalanceBreakdownCard({
  breakdown,
}: {
  breakdown: StudentBalanceBreakdown;
}) {
  if (!breakdown.invoices.length) return null;
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  return (
    <div className="rounded-xl border-2 border-red-200 bg-red-50 p-5 text-left mb-6">
      <h2 className="font-bold text-slate-900 mb-1">What you owe</h2>
      <p className="text-sm text-slate-600 mb-4">
        Late fees are $50 per missed payment after a 7-day grace period, per the tuition
        financing policy.
      </p>
      <div className="divide-y divide-red-100">
        {breakdown.invoices.map((invoice) => (
          <div key={invoice.invoiceId} className="py-3">
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm font-medium text-slate-900">
                {invoice.invoiceNumber ? `Invoice #${invoice.invoiceNumber}` : 'Invoice'}
                {invoice.dueAt ? (
                  <span className="text-slate-500 font-normal">
                    {' '}
                    · due {new Date(`${invoice.dueAt}T00:00:00Z`).toLocaleDateString()}
                  </span>
                ) : null}
              </p>
              <p className="text-sm font-bold text-slate-900">{money(invoice.totalCents)}</p>
            </div>
            {invoice.lateFeeCents > 0 ? (
              <div className="mt-1 space-y-0.5 text-sm text-slate-600">
                <div className="flex justify-between gap-4">
                  <span>Amount past due</span>
                  <span>{money(invoice.baseCents)}</span>
                </div>
                <div className="flex justify-between gap-4">
                  <span>Late fee</span>
                  <span>{money(invoice.lateFeeCents)}</span>
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="border-t border-red-200 mt-2 pt-3 space-y-1 text-sm">
        <div className="flex justify-between gap-4 text-slate-700">
          <span>Total past due</span>
          <span>{money(breakdown.pastDueCents)}</span>
        </div>
        <div className="flex justify-between gap-4 text-slate-700">
          <span>Late fees</span>
          <span>{money(breakdown.lateFeeCents)}</span>
        </div>
        <div className="flex justify-between gap-4 font-bold text-slate-900 text-base">
          <span>Total owed</span>
          <span>{money(breakdown.totalOwedCents)}</span>
        </div>
      </div>
    </div>
  );
}
