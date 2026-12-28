import { irsDollars } from './federal-1040-2026';
import type { FilingStatus } from './ty2026-base-1040';

/**
 * Form 1040-SS (TY2026) — U.S. Self-Employment Tax Return, including the
 * additional child tax credit for bona fide residents of Puerto Rico (Part II).
 *
 * The 1040-SS carries no federal income tax: Part I totals self-employment and
 * other employment taxes against payments/credits. Part II is the bona fide
 * resident ACTC worksheet (the Schedule 8812 analogue for this form family).
 * Amounts follow the printed form line-for-line; every value is whole dollars.
 */
export type Form1040SSActcInput = {
  /** Part II line 1–2: qualifying children under 17 with the required SSN. */
  qualifyingChildren: number;
  /** Part II line 8: other dependents (children not under 17 and other dependents). */
  otherDependents: number;
  /** Part II line 3: modified adjusted gross income. For 1040-SS filers this is
   *  the AGI-equivalent from the filer's income records (no 1040 is filed). */
  modifiedAgi: number;
  ssnRequirementsMet: boolean;
  /** Part II line 13a: social security, Medicare and Additional Medicare taxes
   *  withheld on Puerto Rico Form 499R-2/W-2PR (territory wage statements). */
  withheldSocialSecurityMedicare: number;
  /** Part II line 13e: Additional Medicare Tax on Medicare wages, Form 8959 line 7. */
  additionalMedicareTaxOnMedicareWages: number;
  /** Part II line 15: Additional Medicare Tax withheld, Form 8959 line 22. */
  additionalMedicareTaxWithheld: number;
};

export type Form1040SSInput = {
  filingStatus: FilingStatus;
  /** Part I line 3: self-employment tax, Schedule SE (Form 1040) line 12. */
  selfEmploymentTax: number;
  /** Part I line 4: household employment taxes, Schedule H (Form 1040). */
  householdEmploymentTax?: number;
  /** Part I line 5a: Additional Medicare Tax on self-employment income, Form 8959. */
  additionalMedicareTaxOnSelfEmployment?: number;
  /** Part I line 5b: Additional Medicare Tax on Medicare wages/RRTA, Form 8959. */
  additionalMedicareTaxOnWages?: number;
  /** Part I line 6a: SS/Medicare tax on unreported tip income, Form 4137. */
  taxOnUnreportedTips?: number;
  /** Part I line 6b: uncollected SS/Medicare tax on tips. */
  uncollectedTaxOnTips?: number;
  /** Part I line 6c: uncollected SS/Medicare tax on wages, Form 8919. */
  uncollectedTaxOnWages?: number;
  /** Part I line 6d: uncollected SS/Medicare tax on group-term life insurance. */
  uncollectedTaxOnGroupTermLife?: number;
  /** Part I line 8: estimated tax payments + amount applied from the prior-year return. */
  estimatedTaxPayments?: number;
  /** Part I line 9: amount paid with a request for extension of time to file. */
  amountPaidWithExtension?: number;
  /** Part I line 11a: Additional Medicare Tax withheld, Form 8959. */
  additionalMedicareTaxWithheld?: number;
  /** Part I line 11b: excess social security tax withheld. */
  excessSocialSecurityTaxWithheld?: number;
  /** Part I line 12b: amount from Schedule 3-A (Form 1040), subtracted at line 12c. */
  schedule3AAmount?: number;
  /** Part I line 15: part of the overpayment applied to next year's estimated tax. */
  appliedToNextYearEstimate?: number;
  /** Part II worksheet; omit when the filer is not a bona fide resident of
   *  Puerto Rico claiming the additional child tax credit. */
  actc?: Form1040SSActcInput;
};

const amount = (value: number | undefined, label: string) => {
  const v = value ?? 0;
  if (!Number.isFinite(v) || v < 0) throw new Error(`Invalid ${label} for Form 1040-SS`);
  return irsDollars(v);
};
const count = (value: number, label: string) => {
  if (!Number.isInteger(value) || value < 0) throw new Error(`Invalid ${label} for Form 1040-SS`);
  return value;
};

export function calculate1040SSActc2026(input: {
  actc: Form1040SSActcInput;
  filingStatus: FilingStatus;
  /** Part I line 3, needed for Part II line 12a (one-half of self-employment tax). */
  selfEmploymentTax: number;
  /** Part I line 5a, needed for Part II line 12b. */
  additionalMedicareTaxOnSelfEmployment: number;
  /** Part I lines 6a/6c/6b+6d feed Part II lines 13b/13c/13d. */
  taxOnUnreportedTips: number;
  uncollectedTaxOnWages: number;
  uncollectedTaxOnTips: number;
  uncollectedTaxOnGroupTermLife: number;
  /** Part I line 11b feeds Part II line 17. */
  excessSocialSecurityTaxWithheld: number;
}) {
  const a = input.actc;
  const children = count(a.qualifyingChildren, 'qualifying child count'),
    others = count(a.otherDependents, 'other dependent count');
  const threshold = input.filingStatus === 'married_joint' ? 400000 : 200000;
  const magi = amount(a.modifiedAgi, 'modified adjusted gross income');
  // Part II lines 2–11: child-count limit after the MAGI phase-out.
  const childLimit = children * 1700;
  const excess = Math.max(0, magi - threshold),
    roundedExcess = Math.ceil(excess / 1000) * 1000;
  const phaseOut = irsDollars(roundedExcess * 0.05);
  const initial = children * 2200 + others * 500;
  const afterPhaseOut = Math.max(0, initial - phaseOut);
  const line11 = Math.min(childLimit, afterPhaseOut);
  // Part II lines 12–18: the payroll/self-employment tax limit.
  const oneHalfSeTax = irsDollars(input.selfEmploymentTax / 2);
  const oneHalfAddlMedicare = irsDollars(input.additionalMedicareTaxOnSelfEmployment / 2);
  const withheld = amount(a.withheldSocialSecurityMedicare, 'withheld social security/Medicare tax');
  const addlMedicareOnWages = amount(
    a.additionalMedicareTaxOnMedicareWages,
    'Additional Medicare Tax on Medicare wages',
  );
  // Part II line 13f: lines 13a (W-2PR withholding) + 13b (Form 4137) + 13c
  // (Form 8919) + 13d (uncollected on tips/group-term life) + 13e (Form 8959).
  const totalWithheldUncollectedUnreported =
    withheld +
    input.taxOnUnreportedTips +
    input.uncollectedTaxOnWages +
    input.uncollectedTaxOnTips +
    input.uncollectedTaxOnGroupTermLife +
    addlMedicareOnWages;
  const line14 = oneHalfSeTax + oneHalfAddlMedicare + totalWithheldUncollectedUnreported;
  const line16 = Math.max(0, line14 - amount(a.additionalMedicareTaxWithheld, 'Additional Medicare Tax withheld'));
  const line18 = Math.max(0, line16 - input.excessSocialSecurityTaxWithheld);
  const credit =
    a.ssnRequirementsMet && children > 0 ? Math.min(line11, line18) : 0;
  return {
    qualifyingChildren: children,
    otherDependents: others,
    childLimit,
    modifiedAgi: magi,
    threshold,
    magiAboveThreshold: excess > 0,
    roundedExcess,
    phaseOut,
    initial,
    afterPhaseOut,
    line11,
    oneHalfSeTax,
    oneHalfAddlMedicare,
    totalSeAddlMedicare: oneHalfSeTax + oneHalfAddlMedicare,
    /** Part II line 13a (W-2PR withholding) and line 13e (Form 8959 line 7). */
    withheldSocialSecurityMedicare: withheld,
    additionalMedicareTaxOnMedicareWages: addlMedicareOnWages,
    /** Part II line 13f. */
    totalWithheldUncollectedUnreported,
    line14,
    additionalMedicareTaxWithheld: amount(a.additionalMedicareTaxWithheld, 'Additional Medicare Tax withheld'),
    line16,
    line18,
    additionalChildTaxCredit: credit,
  };
}

export function calculateForm1040SS2026(input: Form1040SSInput) {
  const line3 = amount(input.selfEmploymentTax, 'self-employment tax');
  const line4 = amount(input.householdEmploymentTax, 'household employment tax');
  const line5a = amount(input.additionalMedicareTaxOnSelfEmployment, 'Additional Medicare Tax on self-employment income');
  const line5b = amount(input.additionalMedicareTaxOnWages, 'Additional Medicare Tax on wages');
  const line6a = amount(input.taxOnUnreportedTips, 'tax on unreported tips');
  const line6b = amount(input.uncollectedTaxOnTips, 'uncollected tax on tips');
  const line6c = amount(input.uncollectedTaxOnWages, 'uncollected tax on wages');
  const line6d = amount(input.uncollectedTaxOnGroupTermLife, 'uncollected tax on group-term life insurance');
  const line6e = line4 + line5b + line6a + line6b + line6c + line6d;
  const line7 = line3 + line5a + line6e;
  const actc = input.actc
    ? calculate1040SSActc2026({
        actc: input.actc,
        filingStatus: input.filingStatus,
        selfEmploymentTax: line3,
        additionalMedicareTaxOnSelfEmployment: line5a,
        taxOnUnreportedTips: line6a,
        uncollectedTaxOnWages: line6c,
        uncollectedTaxOnTips: line6b,
        uncollectedTaxOnGroupTermLife: line6d,
        excessSocialSecurityTaxWithheld: amount(input.excessSocialSecurityTaxWithheld, 'excess social security tax withheld'),
      })
    : null;
  const line10 = actc?.additionalChildTaxCredit ?? 0;
  const line8 = amount(input.estimatedTaxPayments, 'estimated tax payments');
  const line9 = amount(input.amountPaidWithExtension, 'amount paid with extension request');
  const line11a = amount(input.additionalMedicareTaxWithheld, 'Additional Medicare Tax withheld');
  const line11b = amount(input.excessSocialSecurityTaxWithheld, 'excess social security tax withheld');
  const line12a = line8 + line9 + line10 + line11a + line11b;
  const line12b = amount(input.schedule3AAmount, 'Schedule 3-A amount');
  const line12c = line12a - line12b;
  const overpaid = Math.max(0, line12c - line7);
  const applied = amount(input.appliedToNextYearEstimate, 'amount applied to next year estimate');
  if (applied > overpaid)
    throw new Error('Amount applied to next year estimate cannot exceed the overpayment');
  const refund = overpaid - applied;
  const owed = Math.max(0, line7 - line12c);
  return {
    lines: {
      '3': line3,
      '4': line4,
      '5a': line5a,
      '5b': line5b,
      '6a': line6a,
      '6b': line6b,
      '6c': line6c,
      '6d': line6d,
      '6e': line6e,
      '7': line7,
      '8': line8,
      '9': line9,
      '10': line10,
      '11a': line11a,
      '11b': line11b,
      '12a': line12a,
      '12b': line12b,
      '12c': line12c,
      '13': overpaid,
      '14a': refund,
      '15': applied,
      '16': owed,
    },
    actc,
    atsAccepted: false as const,
  };
}
