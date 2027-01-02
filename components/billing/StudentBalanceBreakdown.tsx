import type {
  StudentBalanceBreakdown,
  StudentBillingStatus,
} from '@/lib/billing/student-balance';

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

/**
 * The dashboard form of the student's billing state (owner order,
 * Jan 2, 2027: the corrected state must be on the dashboard when the
 * student logs in). When something is owed it renders the exact "What
 * you owe" breakdown above; when the account is current it says so in
 * the same plain figures — paid so far, $0 past due, $0 late fees —
 * plus the rest of the plan (installments remaining, remaining tuition,
 * next payment date) read from the student's own schedule.
 */
export function StudentBillingStatusCard({
  status,
  billingHref = '/billing',
}: {
  status: StudentBillingStatus;
  billingHref?: string;
}) {
  if (!status.hasBillingAccount) return null;
  if (status.breakdown.invoices.length) {
    return <StudentBalanceBreakdownCard breakdown={status.breakdown} />;
  }
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  const plan = status.plan;
  const paidInFull =
    plan != null &&
    ((plan.installmentsRemaining != null && plan.installmentsRemaining === 0) ||
      (plan.remainingTuitionCents != null && plan.remainingTuitionCents === 0));
  const cadenceWord = plan?.cadence === 'weekly' ? 'weekly' : plan?.cadence ? plan.cadence : null;
  return (
    <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50 p-5 text-left mb-6">
      <h2 className="font-bold text-slate-900 mb-1">
        {paidInFull ? 'Your tuition is paid in full' : "You're paid up"}
      </h2>
      <p className="text-sm text-slate-600 mb-4">
        Nothing is past due on your account. Your payments and your plan are shown below —
        they match your invoices exactly.
      </p>
      <div className="space-y-1 text-sm">
        <div className="flex justify-between gap-4 text-slate-700">
          <span>Paid so far</span>
          <span>{money(status.paidCents)}</span>
        </div>
        <div className="flex justify-between gap-4 text-slate-700">
          <span>Past due</span>
          <span>{money(status.breakdown.pastDueCents)}</span>
        </div>
        <div className="flex justify-between gap-4 text-slate-700">
          <span>Late fees</span>
          <span>{money(status.breakdown.lateFeeCents)}</span>
        </div>
        {plan?.remainingTuitionCents != null ? (
          <div className="flex justify-between gap-4 text-slate-700">
            <span>Remaining balance</span>
            <span>{money(plan.remainingTuitionCents)}</span>
          </div>
        ) : null}
        {plan && plan.installmentsRemaining != null && plan.installmentsTotal != null ? (
          <div className="flex justify-between gap-4 text-slate-700">
            <span>Payments remaining</span>
            <span>
              {plan.installmentsRemaining} of {plan.installmentsTotal}
              {cadenceWord ? ` ${cadenceWord} payments` : ' payments'} of {money(plan.amountCents)}
            </span>
          </div>
        ) : null}
        {plan?.nextInvoiceDate && !paidInFull ? (
          <div className="flex justify-between gap-4 text-slate-700">
            <span>Next payment date</span>
            <span>
              {new Date(`${plan.nextInvoiceDate}T00:00:00Z`).toLocaleDateString()}
            </span>
          </div>
        ) : null}
      </div>
      {plan?.autopay === 'awaiting_authorization' ? (
        <p className="mt-4 text-sm text-slate-700">
          Automatic payments are not on yet. Sign your recurring-payment release in Billing
          &amp; Payments to turn them on.
        </p>
      ) : plan?.autopay === 'manual' ? (
        <p className="mt-4 text-sm text-slate-700">
          Automatic payments are not set up on your account — you pay each invoice yourself
          when it arrives.
        </p>
      ) : plan?.autopay === 'active' ? (
        <p className="mt-4 text-sm text-slate-700">Automatic payments are on.</p>
      ) : null}
      <p className="mt-3 text-sm">
        <a href={billingHref} className="font-semibold text-emerald-900 underline">
          Open Billing &amp; Payments →
        </a>
      </p>
    </div>
  );
}
