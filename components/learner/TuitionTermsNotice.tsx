import { TUITION_LATE_FEE_POLICY as terms } from '@/lib/billing/tuition-late-fee-policy';
export function TuitionTermsNotice() {
  return (
    <details
      aria-label="Automatic payment and late-fee terms"
      className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-6 text-slate-600"
    >
      <summary className="cursor-pointer font-semibold text-slate-900">Payment dates &amp; agreement terms</summary>
      <p>
        Keep your payment information on file with the secure payment provider and complete the
        signed recurring-payment authorization and provider agreement. Automatic payments begin only
        when that agreement is active. QuickBooks records confirmed payments.
      </p>
      <p className="mt-2">
        Under the tuition financing policy: you have {terms.gracePeriodDays} calendar days after
        the due date to resolve a payment. Once the grace period has passed, a late fee of $
        {terms.lateFeeCents / 100} is charged once per missed payment — it is added to the invoice,
        the updated invoice is sent to you, and your dashboard shows the amount past due, the late
        fee, and the total owed. While a payment is past due, dashboard and clock-in access are
        held; making the payment restores access automatically. There is no per-day fee and no
        reactivation fee.
      </p>
      <p className="mt-2">
        Funded and externally financed payments follow their own terms and are never charged a
        late fee. Billing, support, timekeeping and required records remain available.
      </p>
    </details>
  );
}
