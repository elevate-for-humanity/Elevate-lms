/** Original formative bookkeeping cases. Never posts financial records or awards credit. */
export type BusinessPracticeCase = {
  id: string;
  section: number;
  title: string;
  brief: string;
  sourceLabel: string;
  targetLabel: string;
  unitLabel: string;
  maxUnits: number;
  requiredUnits: number;
  fields: Array<{ id: string; label: string }>;
  expected: (units: number) => number[];
  explanation: string;
};

export const BOOKKEEPING_TRANSFER_CASES: readonly BusinessPracticeCase[] = [
  {
    id: 'supplies-entry',
    section: 3,
    title: 'Trace a cash purchase into two accounts',
    brief:
      'The business starts with $1,000 cash and no supplies. A receipt supports a $300 cash purchase of supplies, with no tax in this fictional case. Move six $50 blocks from Cash to Supplies, then record the balances. No supplies have been consumed.',
    sourceLabel: 'Cash',
    targetLabel: 'Supplies',
    unitLabel: '$50 of value',
    maxUnits: 20,
    requiredUnits: 6,
    fields: [
      { id: 'cash', label: 'Ending cash ($)' },
      { id: 'supplies', label: 'Ending supplies asset ($)' },
    ],
    expected: (units) => [1000 - units * 50, units * 50],
    explanation:
      'Debit Supplies and credit Cash $300. This exchanges assets; buying supplies does not establish that they were consumed as an expense.',
  },
  {
    id: 'receivable-collection',
    section: 6,
    title: 'Collect a receivable without repeating revenue',
    brief:
      'An existing $950 invoice was already recorded as revenue. The customer now pays $400 into an initially empty bank account. Move eight $50 blocks from Receivable to Cash. Record the remaining receivable and revenue from this collection alone.',
    sourceLabel: 'Receivable',
    targetLabel: 'Cash',
    unitLabel: '$50 collected',
    maxUnits: 19,
    requiredUnits: 8,
    fields: [
      { id: 'receivable', label: 'Remaining receivable ($)' },
      { id: 'revenue', label: 'New revenue from collection ($)' },
    ],
    expected: (units) => [950 - units * 50, 0],
    explanation:
      'Debit Cash and credit Accounts Receivable $400. Collection settles an existing asset and does not record the sale a second time.',
  },
  {
    id: 'inventory-sale',
    section: 7,
    title: 'Move sold stock into cost of goods sold',
    brief:
      'There are 20 identical units costing $12 each. Five units sell for $30 each, excluding tax. Move five units from Stock to Sold, then calculate ending inventory, cost of goods sold and gross profit. Ignore other expenses.',
    sourceLabel: 'Stock',
    targetLabel: 'Sold',
    unitLabel: 'one inventory unit',
    maxUnits: 20,
    requiredUnits: 5,
    fields: [
      { id: 'inventory', label: 'Ending inventory asset ($)' },
      { id: 'cogs', label: 'Cost of goods sold ($)' },
      { id: 'gross', label: 'Gross profit ($)' },
    ],
    expected: (units) => [(20 - units) * 12, units * 12, units * (30 - 12)],
    explanation:
      'The five sold units cost $60 and generate $150 sales, giving $90 gross profit. The other 15 units remain a $180 asset.',
  },
  {
    id: 'payable-settlement',
    section: 10,
    title: 'Settle a recorded supplier payable once',
    brief:
      'A supplier bill of $600 was already recorded when supplies arrived. Cash is $1,000. Pay $400 now: move four $100 blocks from Cash to Supplier payment, then calculate the remaining payable and cash. Do not create a second expense.',
    sourceLabel: 'Cash',
    targetLabel: 'Supplier payment',
    unitLabel: '$100 paid',
    maxUnits: 10,
    requiredUnits: 4,
    fields: [
      { id: 'payable', label: 'Remaining payable ($)' },
      { id: 'cash', label: 'Ending cash ($)' },
      { id: 'expense', label: 'New expense from settlement ($)' },
    ],
    expected: (units) => [600 - units * 100, 1000 - units * 100, 0],
    explanation:
      'Debit Accounts Payable and credit Cash $400. The $200 remaining payable stays open. The original bill, not its payment, established the purchase.',
  },
  {
    id: 'bank-reconciliation',
    section: 15,
    title: 'Reconcile bank timing items with evidence',
    brief:
      'The bank statement ends at $1,500. The books end at $1,650 before a $25 unrecorded bank charge. A verified $200 deposit is in transit and $75 of checks remain outstanding. Move four $50 deposit blocks into Bank adjustment, then reconcile each side. Do not post the timing items again in the books.',
    sourceLabel: 'Deposit in transit',
    targetLabel: 'Bank adjustment',
    unitLabel: '$50 of deposit',
    maxUnits: 4,
    requiredUnits: 4,
    fields: [
      { id: 'bank', label: 'Adjusted bank balance ($)' },
      { id: 'books', label: 'Adjusted book balance ($)' },
      { id: 'difference', label: 'Unexplained difference ($)' },
    ],
    expected: (units) => [1500 + units * 50 - 75, 1650 - 25, 1500 + units * 50 - 75 - (1650 - 25)],
    explanation:
      'Bank: $1,500 + $200 − $75 = $1,625. Books: $1,650 − $25 = $1,625. Record the supported bank charge, not the already-recorded deposit or checks.',
  },
  {
    id: 'profit-vs-cash',
    section: 16,
    title: 'Separate credit revenue from collected cash',
    brief:
      'Services worth $1,000 were earned and invoiced this period. The customer pays only $300. There are no expenses, taxes or other transactions in this fictional case. Move three $100 blocks from Receivable to Cash, then compare profit, cash collected and unpaid invoices.',
    sourceLabel: 'Receivable',
    targetLabel: 'Cash',
    unitLabel: '$100 collected',
    maxUnits: 10,
    requiredUnits: 3,
    fields: [
      { id: 'profit', label: 'Accrual profit ($)' },
      { id: 'cash', label: 'Cash collected ($)' },
      { id: 'receivable', label: 'Remaining receivable ($)' },
    ],
    expected: (units) => [1000, units * 100, 1000 - units * 100],
    explanation:
      'The earned $1,000 is revenue under the stated accrual basis. Collecting $300 leaves $700 receivable; profit and cash differ because of timing.',
  },
];

export function businessWorkbookPractice(
  workbookSlug: string,
  sectionNumber: number,
): BusinessPracticeCase | null {
  if (workbookSlug !== 'intuit-bookkeeping-guided-practice') return null;
  // Main-course copies retain their canonical chapter number plus 100.
  const section =
    sectionNumber >= 101 && sectionNumber <= 118 ? sectionNumber - 100 : sectionNumber;
  return BOOKKEEPING_TRANSFER_CASES.find((item) => item.section === section) ?? null;
}

export function validPracticeUnits(value: number, task: BusinessPracticeCase): boolean {
  return Number.isInteger(value) && value >= 0 && value <= task.maxUnits;
}

export function checkBusinessWorkbookPractice(
  task: BusinessPracticeCase,
  units: number,
  answers: readonly string[],
): boolean[] {
  if (!validPracticeUnits(units, task)) return task.fields.map(() => false);
  const expected = task.expected(units);
  return task.fields.map((_, index) => {
    const answer = answers[index]?.trim();
    if (!answer || !/^-?\d+(?:\.\d{1,2})?$/.test(answer)) return false;
    return Number.isFinite(Number(answer)) && Math.abs(Number(answer) - expected[index]) < 0.005;
  });
}
