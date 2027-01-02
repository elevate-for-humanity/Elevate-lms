import { CreditCard } from 'lucide-react';
import { TuitionTermsNotice } from '@/components/learner/TuitionTermsNotice';

/**
 * Owner requirement (Elizabeth Greene, Jan 2, 2027): every self-pay student
 * goes on automatic payments and signs the recurring-payment paperwork as a
 * requirement of starting. This notice is the application disclosure — it is
 * shown on the self-pay path BEFORE the deposit is paid, and nowhere else:
 * agency-funded students are never asked for a deposit or this paperwork.
 *
 * The requirement-and-sequence paragraph below is the owner's approved copy,
 * used verbatim. The detailed fee terms render from TuitionTermsNotice,
 * which reads the single policy source (TUITION_LATE_FEE_POLICY) — never
 * restate the fee figures here, so the disclosure cannot drift from the
 * policy the billing machinery enforces.
 */
export default function AutopayRequirementNotice() {
  return (
    <div
      className="rounded-2xl border-2 border-blue-300 bg-blue-50 p-5 text-slate-950"
      role="note"
      aria-label="Automatic payment requirement for self-pay students"
    >
      <div className="flex items-start gap-3">
        <CreditCard className="mt-0.5 h-6 w-6 shrink-0 text-blue-800" />
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-6">
            <strong className="font-black">
              Automatic payments are required for self-pay students.
            </strong>{' '}
            <span className="font-semibold">
              After you pay your $600 deposit, you will sign the recurring-payment paperwork and
              set up automatic payments for your weekly installments before you start. If a payment
              is missed, you have a 7-day grace period; after that, a one-time $50 late fee is added
              to the invoice for that missed payment. This requirement does not apply to students
              funded by an agency or program.
            </span>
          </p>
          <TuitionTermsNotice />
        </div>
      </div>
    </div>
  );
}
