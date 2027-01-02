import { CreditCard } from 'lucide-react';
import { TuitionTermsNotice } from '@/components/learner/TuitionTermsNotice';
import { programInstallmentTerms } from '@/lib/programs/installment-terms';

/**
 * Owner requirement (Elizabeth Greene, Jan 2, 2027): every self-pay student
 * goes on automatic payments and signs the recurring-payment paperwork as a
 * requirement of starting. This notice is the application disclosure — it is
 * shown on the self-pay path BEFORE the deposit is paid, and nowhere else:
 * agency-funded students are never asked for a deposit or this paperwork.
 *
 * The requirement-and-sequence paragraph is the owner's approved copy. The
 * deposit figure and the installment phrase are program-aware (owner ruling,
 * Jan 2, 2027): they are derived from the selected program's own tuition via
 * the same installment-terms module the enroll flow charges from, so the
 * disclosure can never quote a second schedule. Every other word stays
 * exactly as approved. When a surface does not carry the program's tuition,
 * the figures are absent and the paragraph falls back to the owner's
 * standard approved wording ($600 deposit, weekly installments) unchanged.
 *
 * The detailed fee terms render from TuitionTermsNotice, which reads the
 * single policy source (TUITION_LATE_FEE_POLICY) — never restate the fee
 * figures here, so the disclosure cannot drift from the policy the billing
 * machinery enforces.
 */

const COUNT_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
] as const;

function formatDollars(cents: number): string {
  const dollars = cents / 100;
  return cents % 100 === 0
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The deposit and installment figures for one program, derived from its
 * canonical tuition by lib/programs/installment-terms (the calculator,
 * checkout and schedule source). Returns null when the program's terms are
 * not available on the surface — the caller then renders the owner's
 * standard wording rather than a guessed figure.
 */
export function autopayDisclosureFigures(
  programSlug?: string,
  tuitionCents?: number,
): { deposit: string; installments: string } | null {
  if (!programSlug || !tuitionCents || !Number.isFinite(tuitionCents) || tuitionCents <= 0) {
    return null;
  }
  try {
    const terms = programInstallmentTerms(programSlug, Math.round(tuitionCents));
    if (terms.balanceCents <= 0 || terms.installmentCents <= 0 || terms.installmentCount <= 0) {
      return null;
    }
    const amount = formatDollars(terms.installmentCents);
    const installments =
      terms.cadence === 'weekly'
        ? `weekly installments of ${amount}`
        : terms.installmentCount === 1
          ? `one monthly installment of ${amount}`
          : `${COUNT_WORDS[terms.installmentCount] ?? terms.installmentCount} monthly installments of ${amount}`;
    return { deposit: formatDollars(terms.downPaymentCents), installments };
  } catch {
    return null;
  }
}

export default function AutopayRequirementNotice({
  programSlug,
  tuitionCents,
}: {
  /** Slug of the program being applied to, when the surface knows it. */
  programSlug?: string;
  /** That program's canonical tuition in cents, from the same record the surface charges from. */
  tuitionCents?: number;
} = {}) {
  const figures = autopayDisclosureFigures(programSlug, tuitionCents);
  const deposit = figures?.deposit ?? '$600';
  const installments = figures?.installments ?? 'weekly installments';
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
              After you pay your {deposit} deposit, you will sign the recurring-payment paperwork and
              set up automatic payments for your {installments} before you start. If a payment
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
