// The two supplied cases are the published icbp-3-2 lesson's illustrative
// example and independent practice. These are fictional amounts, not rates.
export const PAYROLL_CASES = [
  { title: 'Independent practice', gross: 3600, deductions: 720, employerTaxes: 288 },
  { title: 'Guided example', gross: 2000, deductions: 350, employerTaxes: 160 },
] as const;

export const PAYROLL_STATIONS = [
  { id: 'register', title: 'Prepare the payroll register', model: 'payroll', fields: [
    { id: 'net', label: 'Net pay' },
    { id: 'totalCost', label: 'Total employer expense' },
  ] },
  { id: 'journal', title: 'Post the payroll journal', model: 'ledger', fields: [
    { id: 'wagesDebit', label: 'Debit Wages Expense' },
    { id: 'deductionsCredit', label: 'Credit employee withholding liabilities' },
    { id: 'netCredit', label: 'Credit Net Pay Payable' },
    { id: 'taxDebit', label: 'Debit Employer Payroll Tax Expense' },
    { id: 'taxCredit', label: 'Credit employer tax liabilities' },
  ] },
  { id: 'payment', title: 'Pay and reconcile the liabilities', model: 'bank', fields: [
    { id: 'payDebit', label: 'Net-pay payment: debit Net Pay Payable' },
    { id: 'payCash', label: 'Net-pay payment: credit Cash' },
    { id: 'remitEmployee', label: 'Remittance: debit employee withholding liabilities' },
    { id: 'remitEmployer', label: 'Remittance: debit employer tax liabilities' },
    { id: 'remitCash', label: 'Remittance: credit Cash' },
  ] },
] as const;

export type PayrollField = (typeof PAYROLL_STATIONS)[number]['fields'][number]['id'];
export type PayrollAnswers = Partial<Record<PayrollField, string>>;
export type PayrollCase = (typeof PAYROLL_CASES)[number];

function cents(value: string | undefined): number | null {
  if (value === undefined || !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(amount) && amount <= 99999999999 ? amount : null;
}

export function payrollStationComplete(station: (typeof PAYROLL_STATIONS)[number], answers: PayrollAnswers) {
  return station.fields.every(field => cents(answers[field.id]) !== null);
}

/** Formative arithmetic and tie-out only. Not a grade or instructor approval. */
export function payrollChecks(task: PayrollCase, answers: PayrollAnswers) {
  const net = task.gross - task.deductions;
  const expected: Record<PayrollField, number> = {
    net, totalCost: task.gross + task.employerTaxes,
    wagesDebit: task.gross, deductionsCredit: task.deductions, netCredit: net,
    taxDebit: task.employerTaxes, taxCredit: task.employerTaxes,
    payDebit: net, payCash: net,
    remitEmployee: task.deductions, remitEmployer: task.employerTaxes,
    remitCash: task.deductions + task.employerTaxes,
  };
  return PAYROLL_STATIONS.flatMap(station => station.fields.map(field => ({
    ...field,
    matches: cents(answers[field.id]) === expected[field.id] * 100,
  })));
}

/** Preserve the learner's actual figures, including mistakes. The existing
 * Practice 1 answer is the only saved artifact; the instructor reviews it. */
export function payrollWorkpaper(task: PayrollCase, answers: PayrollAnswers) {
  if (!PAYROLL_STATIONS.every(station => payrollStationComplete(station, answers))) return null;
  return [
    `Payroll workpaper — ${task.title} (fictional exercise)`,
    `Source register: gross wages $${task.gross}; employee deductions $${task.deductions}; employer taxes $${task.employerTaxes}.`,
    ...PAYROLL_STATIONS.flatMap(station => [
      station.title,
      ...station.fields.map(field => `${field.label}: $${(cents(answers[field.id])! / 100).toFixed(2)}`),
    ]),
    'Formative workpaper; instructor review is separate.',
  ].join('\n');
}
