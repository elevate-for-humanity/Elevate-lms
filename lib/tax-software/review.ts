/**
 * Full-return review + completion packet (2026-12-12).
 *
 * The workspace previously showed only an estimate (refund/owed, income tax,
 * payments). A taxpayer must be able to inspect the whole return — every
 * Form 1040 line amount, the forms included, and the refund/amount-owed
 * result — before signing, and keep a printable copy. This module turns the
 * saved TY2026 calculation into that review and into the honest completion
 * packets: (a) print/sign/mail, (b) Form 8879 preparer e-file handoff
 * authorization summary. Neither packet is an IRS submission and both say so.
 * No SSN or bank details are ever included (they stay in the encrypted
 * private profile).
 */
import type { calculateFederal1040_2026 } from './calculation/federal-1040-2026';
import {
  COMPLETION_DISCLOSURE,
  IRS_FORM_8879_URL,
  IRS_WHERE_MY_REFUND_URL,
  IRS_WHERE_TO_FILE_URL,
} from './workspace';

export type FederalCalculation = ReturnType<typeof calculateFederal1040_2026>;

/** Form 1040 (TY2026) line labels for every line the calculator produces. */
export const FORM_1040_LINE_LABELS: Record<string, string> = {
  '1a': 'Total amount from Form W-2, box 1',
  '1z': 'Total income from line 1',
  '2b': 'Taxable interest',
  '3a': 'Qualified dividends',
  '3b': 'Ordinary dividends',
  '4b': 'IRA distributions — taxable amount',
  '5b': 'Pensions and annuities — taxable amount',
  '6b': 'Social security benefits — taxable amount',
  '7a': 'Capital gain or (loss)',
  '8': 'Additional income from Schedule 1',
  '9': 'Total income',
  '10': 'Total adjustments',
  '11a': 'Adjusted gross income',
  '11b': 'Adjusted gross income (continued)',
  '12e': 'Standard deduction or itemized deductions',
  '12f': 'Charitable contributions if taking the standard deduction',
  '13a': 'Additional deductions',
  '13b': 'Qualified business income deduction',
  '14': 'Total nonrefundable deductions',
  '15': 'Taxable income',
  '16': 'Tax',
  '17': 'Amount from Schedule 2, line 2',
  '18': 'Total before credits',
  '19': 'Child tax credit / credit for other dependents',
  '20': 'Amount from Schedule 3, line 14',
  '21': 'Add lines 19 and 20',
  '22': 'Subtract line 21 from line 18',
  '23': 'Other taxes, including self-employment tax',
  '24': 'Total other taxes / total tax',
  '25a': 'Federal income tax withheld from W-2(s)',
  '25d': 'Total withheld',
  '26': 'Estimated tax payments',
  '27a': 'Earned income credit (EIC)',
  '28': 'Additional child tax credit',
  '29': 'American opportunity credit',
  '31': 'Amount from Schedule 3, line 15',
  '32': 'Total other payments and refundable credits',
  '33': 'Total other payments / total payments',
  '34': 'Overpaid',
  '35a': 'Amount of line 34 to be refunded',
  '37': 'Amount you owe',
};

export type ReviewLine = { line: string; label: string; amount: number };

export type ReturnReview = {
  taxYear: number;
  filingStatus: string;
  lines: ReviewLine[];
  totalIncome: number;
  adjustedGrossIncome: number;
  taxableIncome: number;
  totalTax: number;
  totalPayments: number;
  refundAmount: number;
  amountOwed: number;
  outcome: 'refund' | 'amount_owed' | 'zero_balance';
};

export function buildReturnReview(calculation: FederalCalculation): ReturnReview {
  const lines = Object.entries(calculation.lines)
    .map(([line, amount]) => ({
      line,
      label: FORM_1040_LINE_LABELS[line] ?? `Form 1040 line ${line}`,
      amount: Number(amount),
    }))
    .sort((a, b) => a.line.localeCompare(b.line, undefined, { numeric: true }));
  return {
    taxYear: calculation.taxYear,
    filingStatus: calculation.filingStatus,
    lines,
    totalIncome: calculation.totalIncome,
    adjustedGrossIncome: calculation.adjustedGrossIncome,
    taxableIncome: calculation.taxableIncome,
    totalTax: calculation.totalTax,
    totalPayments: calculation.totalPayments,
    refundAmount: calculation.refundAmount,
    amountOwed: calculation.amountOwed,
    outcome:
      calculation.amountOwed > 0
        ? 'amount_owed'
        : calculation.refundAmount > 0
          ? 'refund'
          : 'zero_balance',
  };
}

const money = (value: number) =>
  `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type PacketInput = {
  review: ReturnReview;
  forms: { code: string; name: string }[];
  generatedAt: string;
  /** True once the taxpayer saved signature authorization in the workspace. */
  signedInWorkspace: boolean;
};

function reviewSection({ review, forms }: PacketInput): string[] {
  const outcome =
    review.outcome === 'amount_owed'
      ? `Amount you owe (line 37): ${money(review.amountOwed)}`
      : review.outcome === 'refund'
        ? `Refund (line 35a): ${money(review.refundAmount)}`
        : 'No refund and no amount owed on this calculation.';
  return [
    `Tax year: ${review.taxYear}`,
    `Filing status: ${review.filingStatus.replaceAll('_', ' ')}`,
    '',
    'Forms included in this preparation:',
    ...forms.map((form) => `  - ${form.code}: ${form.name}`),
    '',
    'Form 1040 line amounts:',
    ...review.lines.map(
      (entry) => `  Line ${entry.line} — ${entry.label}: ${money(entry.amount)}`,
    ),
    '',
    `Total income: ${money(review.totalIncome)}`,
    `Adjusted gross income: ${money(review.adjustedGrossIncome)}`,
    `Taxable income: ${money(review.taxableIncome)}`,
    `Total tax: ${money(review.totalTax)}`,
    `Total payments: ${money(review.totalPayments)}`,
    outcome,
  ];
}

/** Printable copy of the full return review for the taxpayer's records. */
export function buildReviewCopyPacket(input: PacketInput): string {
  return [
    'TAX RETURN REVIEW COPY — KEEP FOR YOUR RECORDS',
    `Generated: ${input.generatedAt}`,
    '',
    COMPLETION_DISCLOSURE,
    '',
    ...reviewSection(input),
    '',
    `Track a filed refund with the IRS: ${IRS_WHERE_MY_REFUND_URL}`,
    'This copy contains no Social Security number or bank details.',
  ].join('\n');
}

/**
 * Print/sign/mail completion packet. The workspace cannot e-file, so the
 * taxpayer prints this packet with the official forms, signs, and mails to
 * the IRS address for their state/form (linked, never guessed here).
 */
export function buildMailPacket(input: PacketInput): string {
  return [
    'PRINT, SIGN AND MAIL PACKET',
    `Generated: ${input.generatedAt}`,
    '',
    COMPLETION_DISCLOSURE,
    '',
    'How to finish by mail:',
    '1. Review every line below. If anything is wrong, correct it in the',
    '   workspace, recalculate, and download a fresh packet.',
    '2. Print this packet and the official IRS forms for your return',
    '   (Form 1040 and each schedule listed below) from irs.gov, and',
    '   transfer the amounts, or ask a preparer to print the official forms.',
    '3. Sign and date the return (both spouses on a joint return). Attach',
    '   copies of W-2s and any 1099s showing federal withholding.',
    '4. Mail to the IRS address for your state and form:',
    `   ${IRS_WHERE_TO_FILE_URL}`,
    '5. Keep a copy of everything. After mailing, mark the return as mailed',
    '   in your workspace tracker and check your refund with the IRS:',
    `   ${IRS_WHERE_MY_REFUND_URL}`,
    '',
    input.signedInWorkspace
      ? 'You authorized an electronic signature in the workspace. A mailed return still needs your handwritten signature on the printed form.'
      : 'You have not signed in the workspace yet. Sign the printed form by hand before mailing.',
    '',
    ...reviewSection(input),
    '',
    'Taxpayer signature: ________________________________  Date: ____________',
    'Spouse signature (joint return): _____________________  Date: ____________',
    '',
    'This packet contains no Social Security number or bank details. Write',
    'those only on the official IRS forms, never on copies you email.',
  ].join('\n');
}

/**
 * Form 8879 preparer e-file handoff authorization summary. Form 8879 is the
 * IRS e-file signature authorization an Electronic Return Originator (ERO)
 * must complete with the taxpayer before transmitting. This summary records
 * the taxpayer's authorization in the workspace; the preparer/ERO completes
 * and retains the official Form 8879 — this page does not replace it and
 * nothing is transmitted by generating it.
 */
export function buildForm8879HandoffPacket(input: PacketInput): string {
  return [
    'FORM 8879 PREPARER E-FILE HANDOFF — AUTHORIZATION SUMMARY',
    `Generated: ${input.generatedAt}`,
    '',
    COMPLETION_DISCLOSURE,
    '',
    'What this is:',
    'You are asking a tax preparer / Electronic Return Originator (ERO) to',
    'e-file the return summarized below for you. Before transmitting, the',
    'ERO must complete the official IRS Form 8879 (IRS e-file Signature',
    'Authorization) with you and keep it on file:',
    `  ${IRS_FORM_8879_URL}`,
    '',
    'By signing below (and the official Form 8879 with your preparer) you:',
    '- Confirm you reviewed the complete return below and it is true,',
    '  correct and complete to the best of your knowledge.',
    '- Authorize the ERO to enter your PIN as your electronic signature',
    '  and to transmit this return to the IRS.',
    '- Understand the return is not filed until the preparer transmits it',
    '  and the IRS accepts it. Ask your preparer for the acceptance',
    '  confirmation, then track your refund with the IRS:',
    `  ${IRS_WHERE_MY_REFUND_URL}`,
    '',
    input.signedInWorkspace
      ? 'Workspace signature authorization: recorded (PIN authorization on file).'
      : 'Workspace signature authorization: NOT recorded yet — sign in the workspace or with your preparer before handoff.',
    '',
    ...reviewSection(input),
    '',
    'Taxpayer signature: ________________________________  Date: ____________',
    'Spouse signature (joint return): _____________________  Date: ____________',
    'Preparer / ERO name: ________________________________  PTIN/EFIN: _______',
    '',
    'This summary contains no Social Security number or bank details.',
  ].join('\n');
}

export const PACKET_KINDS = ['review', 'mail', 'form8879'] as const;
export type PacketKind = (typeof PACKET_KINDS)[number];

export function buildPacket(kind: PacketKind, input: PacketInput): string {
  if (kind === 'mail') return buildMailPacket(input);
  if (kind === 'form8879') return buildForm8879HandoffPacket(input);
  return buildReviewCopyPacket(input);
}
