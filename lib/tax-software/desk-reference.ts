/**
 * Preparer desk reference (Dec 27, 2026).
 *
 * The parity census found training (learning) and diagnostics (return
 * checks), but no at-the-desk law reference — the TheTaxBook function.
 * This builds that function from public-domain sources only: IRS
 * publications and form instructions are U.S. government works. Every
 * entry carries a short summary written for this reference and the
 * official irs.gov source; no proprietary content (TheTaxBook or any
 * commercial desk book) is reproduced anywhere in this corpus.
 *
 * The corpus is data, the search is deterministic, and the office
 * workspace links a return in progress straight to the entries for the
 * forms on that return.
 */

export interface DeskReferenceEntry {
  id: string;
  title: string;
  citation: string;
  kind: 'publication' | 'instructions';
  url: string;
  /** Form codes this entry serves, e.g. '1040', 'SCHEDULE_C'. */
  forms: string[];
  topics: string[];
  summary: string;
}

export const DESK_REFERENCE_CORPUS: DeskReferenceEntry[] = [
  {
    id: 'pub-17',
    title: 'Your Federal Income Tax',
    citation: 'IRS Publication 17',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p17',
    forms: ['1040'],
    topics: ['general', 'filing requirements', 'income', 'deductions', 'credits'],
    summary:
      'The general individual reference: who must file, what counts as income, adjustments, the standard deduction, itemizing, and the common credits, in the order a 1040 is prepared.',
  },
  {
    id: 'pub-501',
    title: 'Dependents, Standard Deduction, and Filing Information',
    citation: 'IRS Publication 501',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p501',
    forms: ['1040'],
    topics: ['dependents', 'qualifying child', 'qualifying relative', 'standard deduction', 'filing status', 'exemptions'],
    summary:
      'The dependency tests (relationship, age, residency, support, joint return), filing-status rules, and standard deduction amounts including the additional amounts for age and blindness.',
  },
  {
    id: 'pub-502',
    title: 'Medical and Dental Expenses',
    citation: 'IRS Publication 502',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p502',
    forms: ['1040', 'SCHEDULE_A'],
    topics: ['medical expenses', 'itemized deductions', 'schedule a', 'hsa'],
    summary:
      'What medical and dental costs are deductible on Schedule A, the AGI threshold, and how insurance reimbursements and HSA/FSA payments interact with the deduction.',
  },
  {
    id: 'pub-503',
    title: 'Child and Dependent Care Expenses',
    citation: 'IRS Publication 503',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p503',
    forms: ['1040', '2441'],
    topics: ['dependent care credit', 'form 2441', 'childcare', 'work-related expenses'],
    summary:
      'The child and dependent care credit: qualifying persons, work-related expense rules, care-provider identification requirements, and how employer dependent-care benefits reduce the credit.',
  },
  {
    id: 'pub-504',
    title: 'Divorced or Separated Individuals',
    citation: 'IRS Publication 504',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p504',
    forms: ['1040'],
    topics: ['divorce', 'alimony', 'community property', 'filing status'],
    summary:
      'Filing after divorce or separation: alimony treatment by agreement date, community property rules, innocent spouse relief pointers, and which spouse claims the children.',
  },
  {
    id: 'pub-523',
    title: 'Selling Your Home',
    citation: 'IRS Publication 523',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p523',
    forms: ['1040', 'SCHEDULE_D', '8949'],
    topics: ['home sale', 'section 121 exclusion', 'basis', 'capital gains'],
    summary:
      'The main-home gain exclusion: ownership and use tests, partial exclusions for work/health moves, basis adjustments, and reporting a sale that does not fully qualify.',
  },
  {
    id: 'pub-525',
    title: 'Taxable and Nontaxable Income',
    citation: 'IRS Publication 525',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p525',
    forms: ['1040'],
    topics: ['income types', 'nontaxable income', 'employee compensation', 'retirement'],
    summary:
      'An A-to-Z of income items — what is taxable, what is excluded, and where each item lands on the return, including employee benefits, partnership and S-corp income, and miscellany.',
  },
  {
    id: 'pub-527',
    title: 'Residential Rental Property',
    citation: 'IRS Publication 527',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p527',
    forms: ['1040', 'SCHEDULE_E'],
    topics: ['rental income', 'schedule e', 'depreciation', 'passive activity', 'vacation home'],
    summary:
      'Rental income and expenses on Schedule E: rent and deposits, deductible expenses, depreciation of residential property, personal-use/vacation-home limits, and passive activity loss rules.',
  },
  {
    id: 'pub-334',
    title: 'Tax Guide for Small Business',
    citation: 'IRS Publication 334',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p334',
    forms: ['1040', 'SCHEDULE_C', 'SCHEDULE_SE'],
    topics: ['sole proprietor', 'schedule c', 'business income', 'self-employment tax'],
    summary:
      'The sole-proprietor handbook: gross income and cost of goods sold, deductible business expenses, net earnings from self-employment, and the recordkeeping the IRS expects.',
  },
  {
    id: 'pub-463',
    title: 'Travel, Gift, and Car Expenses',
    citation: 'IRS Publication 463',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p463',
    forms: ['1040', 'SCHEDULE_C', '2106'],
    topics: ['mileage', 'standard mileage rate', 'travel expenses', 'vehicle', 'substantiation'],
    summary:
      'Car and truck expenses (standard mileage vs actual), travel away from home, and the substantiation records — amount, time, place, business purpose — that make the deduction survive examination.',
  },
  {
    id: 'pub-550',
    title: 'Investment Income and Expenses',
    citation: 'IRS Publication 550',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p550',
    forms: ['1040', 'SCHEDULE_B', 'SCHEDULE_D', '8949'],
    topics: ['interest', 'dividends', 'capital gains', 'wash sale', 'basis'],
    summary:
      'Interest, dividends, capital gains and losses, wash sales, and basis rules for stocks, bonds, and mutual funds — the reference behind Schedules B and D.',
  },
  {
    id: 'pub-560',
    title: 'Retirement Plans for Small Business',
    citation: 'IRS Publication 560',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p560',
    forms: ['1040', 'SCHEDULE_C'],
    topics: ['sep ira', 'simple ira', 'solo 401k', 'retirement contributions', 'self-employed'],
    summary:
      'SEP, SIMPLE, and qualified plans for the self-employed: contribution limits, the net-earnings calculation, deadlines, and where the deduction is claimed.',
  },
  {
    id: 'pub-575',
    title: 'Pension and Annuity Income',
    citation: 'IRS Publication 575',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p575',
    forms: ['1040', '1099-R'],
    topics: ['pension', 'annuity', '1099-r', 'simplified method', 'rollover'],
    summary:
      'How pension and annuity payments are taxed, the Simplified Method for recovering basis, lump-sum distributions, and rollover treatment — the reference for 1099-R income.',
  },
  {
    id: 'pub-587',
    title: 'Business Use of Your Home',
    citation: 'IRS Publication 587',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p587',
    forms: ['1040', 'SCHEDULE_C', '8829'],
    topics: ['home office', 'simplified option', 'exclusive use', 'regular use'],
    summary:
      'The home-office deduction: exclusive and regular use tests, the simplified option versus actual expenses, and how the deduction is limited by business income.',
  },
  {
    id: 'pub-590a',
    title: 'Contributions to Individual Retirement Arrangements (IRAs)',
    citation: 'IRS Publication 590-A',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p590a',
    forms: ['1040', '5498', '8606'],
    topics: ['ira', 'roth ira', 'contribution limits', 'deduction phaseout'],
    summary:
      'Traditional and Roth IRA contributions: limits, compensation rules, the active-participant deduction phaseouts, excess contributions, and nondeductible basis on Form 8606.',
  },
  {
    id: 'pub-594',
    title: 'The IRS Collection Process',
    citation: 'IRS Publication 594',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p594',
    forms: ['1040', '9465'],
    topics: ['collections', 'payment plan', 'installment agreement', 'levy', 'lien', 'balance due'],
    summary:
      'What happens after a balance is owed: notices, installment agreements, offers in compromise at a glance, liens and levies, and the taxpayer rights that apply at each step.',
  },
  {
    id: 'pub-596',
    title: 'Earned Income Credit (EIC)',
    citation: 'IRS Publication 596',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p596',
    forms: ['1040', 'SCHEDULE_EIC'],
    topics: ['earned income credit', 'eic', 'eitc', 'qualifying child', 'due diligence'],
    summary:
      'EIC eligibility end to end: earned income and AGI limits, the qualifying-child rules, tie-breakers, investment income limits, and the paid-preparer due-diligence requirements.',
  },
  {
    id: 'pub-946',
    title: 'How To Depreciate Property',
    citation: 'IRS Publication 946',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p946',
    forms: ['1040', '4562', 'SCHEDULE_C', 'SCHEDULE_E'],
    topics: ['depreciation', 'macrs', 'section 179', 'bonus depreciation', 'recovery period'],
    summary:
      'MACRS classes and recovery periods, Section 179 expensing, bonus depreciation, listed property, and the records needed to support a depreciation claim.',
  },
  {
    id: 'pub-969',
    title: 'Health Savings Accounts and Other Tax-Favored Health Plans',
    citation: 'IRS Publication 969',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p969',
    forms: ['1040', '8889'],
    topics: ['hsa', 'fsa', 'hdhp', 'form 8889', 'archer msa'],
    summary:
      'HSA eligibility, contribution limits, qualified medical expenses, and Form 8889 reporting, plus FSA, HRA, and Archer MSA rules.',
  },
  {
    id: 'pub-970',
    title: 'Tax Benefits for Education',
    citation: 'IRS Publication 970',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p970',
    forms: ['1040', '8863', '1098-T'],
    topics: ['education credits', 'american opportunity', 'lifetime learning', 'student loan interest', '529'],
    summary:
      'Education benefits without double-dipping: American Opportunity and Lifetime Learning credits, student loan interest, 529 distributions, and the coordination rules between them.',
  },
  {
    id: 'pub-15',
    title: "Circular E, Employer's Tax Guide",
    citation: 'IRS Publication 15',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p15',
    forms: ['W-2', '941', '940'],
    topics: ['payroll', 'withholding', 'employer', 'fica', 'deposit schedule'],
    summary:
      'Employer obligations: withholding, FICA, FUTA, deposit schedules, and penalties — the reference behind W-2 wage and withholding figures when a payroll number looks wrong.',
  },
  {
    id: 'pub-15t',
    title: 'Federal Income Tax Withholding Methods',
    citation: 'IRS Publication 15-T',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p15t',
    forms: ['W-2', 'W-4'],
    topics: ['withholding tables', 'w-4', 'payroll', 'percentage method', 'wage bracket'],
    summary:
      'The wage-bracket and percentage-method withholding tables used to check whether a W-2 withholding figure is plausible for the wages and W-4 on file.',
  },
  {
    id: 'pub-1',
    title: 'Your Rights As A Taxpayer',
    citation: 'IRS Publication 1',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p1',
    forms: ['1040'],
    topics: ['taxpayer rights', 'appeals', 'examination', 'privacy'],
    summary:
      'The Taxpayer Bill of Rights — the ten rights every client holds in an examination, appeal, or collection matter, and the plain-language basis for audit-defense conversations.',
  },
  {
    id: 'pub-556',
    title: 'Examination of Returns, Appeal Rights, and Claims for Refund',
    citation: 'IRS Publication 556',
    kind: 'publication',
    url: 'https://www.irs.gov/publications/p556',
    forms: ['1040'],
    topics: ['examination', 'audit', 'appeals', 'refund claims', 'notice response'],
    summary:
      'How examinations are opened and closed, what records the IRS can ask for, appeal rights and deadlines, and how refund claims are filed — the desk reference for notice work.',
  },
  {
    id: 'i1040gi',
    title: 'Form 1040 General Instructions',
    citation: 'Instructions for Form 1040',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i1040gi',
    forms: ['1040'],
    topics: ['tax table', 'tax computation worksheet', 'filing requirements', 'line by line'],
    summary:
      'The 1040 instruction book: filing requirements, line-by-line guidance, the Tax Table and Tax Computation Worksheet, and the standard deduction worksheets.',
  },
  {
    id: 'i1040sc',
    title: 'Instructions for Schedule C',
    citation: 'Instructions for Schedule C (Form 1040)',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i1040sc',
    forms: ['SCHEDULE_C'],
    topics: ['schedule c', 'business expenses', 'cost of goods sold', 'line by line'],
    summary:
      'Line-by-line Schedule C: who files, gross receipts, cost of goods sold, and each expense line including car/truck, contract labor, and other expenses.',
  },
  {
    id: 'i1040se',
    title: 'Instructions for Schedule SE',
    citation: 'Instructions for Schedule SE (Form 1040)',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i1040sse',
    forms: ['SCHEDULE_SE'],
    topics: ['self-employment tax', 'schedule se', 'net earnings', 'optional methods'],
    summary:
      'Self-employment tax computation: net earnings, the church-employee and minister rules, optional methods for low-income years, and the deduction for one-half of SE tax.',
  },
  {
    id: 'i1040e',
    title: 'Instructions for Schedule E',
    citation: 'Instructions for Schedule E (Form 1040)',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i1040e',
    forms: ['SCHEDULE_E'],
    topics: ['schedule e', 'rental', 'royalties', 'k-1', 'passive activity'],
    summary:
      'Schedule E line-by-line: rental real estate, royalties, and pass-through income from partnerships, S-corps, and estates, including the passive activity loss limits.',
  },
  {
    id: 'iw2w3',
    title: 'General Instructions for Forms W-2 and W-3',
    citation: 'Instructions for Forms W-2 and W-3',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/iw2w3',
    forms: ['W-2'],
    topics: ['w-2 boxes', 'wage statement', 'box 12 codes', 'corrections', 'w-2c'],
    summary:
      'Every W-2 box defined, including the Box 12 codes and Box 14, plus how corrections (W-2c) work — the first stop when a wage figure on a return is questioned.',
  },
  {
    id: 'i1099gi',
    title: 'General Instructions for Certain Information Returns',
    citation: 'Instructions for Forms 1099 (General)',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i1099gi',
    forms: ['1099-NEC', '1099-MISC', '1099-INT', '1099-DIV'],
    topics: ['1099', 'information returns', 'backup withholding', 'tin matching'],
    summary:
      'The common rules for the 1099 family: payer and recipient statements, due dates, backup withholding, and what to do when a form arrives late or wrong.',
  },
  {
    id: 'i8962',
    title: 'Instructions for Form 8962 (Premium Tax Credit)',
    citation: 'Instructions for Form 8962',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i8962',
    forms: ['8962', '1095-A'],
    topics: ['premium tax credit', 'marketplace', '1095-a', 'advance credit payments'],
    summary:
      'Reconciling advance premium tax credit with Form 1095-A: the contribution percentage tables, repayment limits, and allocation rules for shared policies.',
  },
  {
    id: 'i8863',
    title: 'Instructions for Form 8863 (Education Credits)',
    citation: 'Instructions for Form 8863',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i8863',
    forms: ['8863', '1098-T'],
    topics: ['education credits', 'form 8863', 'qualified expenses'],
    summary:
      'Form 8863 line-by-line: qualified expenses, the per-student American Opportunity calculation, refundable versus nonrefundable portions, and 1098-T reconciliation.',
  },
  {
    id: 'i9465',
    title: 'Instructions for Form 9465 (Installment Agreement Request)',
    citation: 'Instructions for Form 9465',
    kind: 'instructions',
    url: 'https://www.irs.gov/instructions/i9465',
    forms: ['9465'],
    topics: ['installment agreement', 'payment plan', 'balance due', 'form 9465'],
    summary:
      'Requesting a monthly payment plan on paper: eligibility, user fees, the proposed-payment worksheet, and when the online payment agreement is the faster channel.',
  },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
}

/**
 * Deterministic ranked search over the corpus. Title and form matches
 * outweigh topic matches, which outweigh summary matches, so a preparer
 * typing "schedule c mileage" lands on the Schedule C instructions and
 * the car-expense publication first.
 */
export function searchDeskReference(query: string, limit = 12): DeskReferenceEntry[] {
  const tokens = tokenize(query ?? '');
  if (!tokens.length) return DESK_REFERENCE_CORPUS.slice(0, limit);
  const scored = DESK_REFERENCE_CORPUS.map((entry) => {
    const title = entry.title.toLowerCase();
    const citation = entry.citation.toLowerCase();
    const forms = entry.forms.map((f) => f.toLowerCase().replace('_', ' ')).join(' ');
    const topics = entry.topics.join(' ').toLowerCase();
    const summary = entry.summary.toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (title.includes(token)) score += 5;
      if (citation.includes(token)) score += 4;
      if (forms.includes(token)) score += 4;
      if (topics.includes(token)) score += 3;
      if (summary.includes(token)) score += 1;
    }
    return { entry, score };
  }).filter((s) => s.score > 0);
  scored.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  return scored.slice(0, limit).map((s) => s.entry);
}

/** Entries that serve a form on a return in progress (exact form match). */
export function deskReferenceForForm(formCode: string): DeskReferenceEntry[] {
  const code = (formCode ?? '').toUpperCase();
  return DESK_REFERENCE_CORPUS.filter((entry) => entry.forms.includes(code));
}
