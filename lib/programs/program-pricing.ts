/**
 * Program pricing configuration — single source of truth for all programs.
 *
 * Programs with fundingEligible=true can be enrolled at $0 through WIOA/WRG.
 * Self-pay students see the fullPrice and payment plan options.
 *
 * NHA exam fees and per-learner material costs: see lib/nha/pricing.ts.
 * The fullPrice here is the tuition charged to the student, which may or may
 * not include NHA materials depending on the program structure.
 */

import { BARBER_PRICING } from './pricing';
import { getInitialProgramInvoiceCents } from './deposit-policy';

export interface ProgramPricing {
  slug: string;
  name: string;
  /**
   * Tuition charged to the student. Null only when no evidenced price
   * exists in any record — the table records the absence rather than
   * inventing a figure (see automotive-technician, Dec 13, 2026).
   */
  fullPrice: number | null;
  fundingEligible: boolean;
  /** Deposit amount for payment plan (typically 35% of full price). Null when fullPrice is null. */
  depositAmount: number | null;
  /**
   * Owner-ruled self-pay weekly installment (dollars), where one applies.
   * Set only from an owner ruling — Dec 24, 2026: the three beauty
   * apprenticeships carry $600 deposit + $100/week. Workforce-funded
   * students are never asked for a deposit (standing rule).
   */
  weeklyAmount?: number | null;
  /**
   * Owner-ruled self-pay monthly installment (dollars), where one applies.
   * Set only from an owner ruling — Dec 27, 2026: CNA carries a $550
   * deposit + 3 monthly payments of $550 on its $2,200 tuition.
   * Workforce-funded students are never asked for a deposit (standing rule).
   */
  monthlyAmount?: number | null;
  /** Duration in weeks */
  durationWeeks: number;
  /** Number of credentials earned */
  credentialCount: number;
  /** Funding sources that cover this program */
  fundingSources: string[];
  /**
   * NHA per-learner cost (materials + exam) passed through to student.
   * Sourced from lib/nha/pricing.ts. Null if not an NHA program.
   */
  nhaCostPerLearner?: number;
  /** NHA exam fee only (subset of nhaCostPerLearner). */
  nhaExamFee?: number;
  /** Regular (non-discounted) price, if different from fullPrice. */
  regularPrice?: number;
  /** Whether Buy Now Pay Later is enabled for this program. */
  bnplEnabled?: boolean;
}

export const PROGRAM_PRICING: Record<string, ProgramPricing> = {
  'hvac-technician': {
    slug: 'hvac-technician',
    name: 'HVAC Technician',
    fullPrice: 5000,
    fundingEligible: true,
    depositAmount: 1000,
    durationWeeks: 20,
    credentialCount: 6,
    fundingSources: ['Workforce Ready Grant', 'WIOA', 'WRG'],
    bnplEnabled: true,
  },
  'barber-apprenticeship': {
    slug: 'barber-apprenticeship',
    name: 'Barber Apprenticeship',
    fullPrice: BARBER_PRICING.fullPrice,
    // Owner correction, Dec 24, 2026 (reconciliation vs production): barber
    // IS WorkOne/WIOA-fundable — active WIOA pathway in program_funding plus
    // two active WIOA-funded enrollments on record.
    fundingEligible: true,
    depositAmount: getInitialProgramInvoiceCents('barber-apprenticeship', BARBER_PRICING.fullPrice * 100) / 100,
    durationWeeks: 50,
    credentialCount: 1,
    fundingSources: ['WIOA'],
  },
  // Owner ruling, Dec 24, 2026: CNA = $2,200 — the one set price. Every
  // other CNA figure (the older full-price, TPP-overview, and "regular"
  // price figures) is superseded.
  // Owner ruling, Dec 27, 2026 (settling the contract audit's A5
  // conflict): CNA self-pay = $550 deposit + 3 monthly payments of $550
  // ($550 + 3 × $550 = $2,200 exactly). The $600 + $100/week shape this
  // table previously declared was never what the billing flow charged and
  // is superseded. The deposit is ruled in lib/programs/deposit-policy.ts
  // and the installment shape in lib/programs/installment-terms.ts; the
  // figures declared here mirror that one source. Workforce-funded
  // students are never asked for a deposit (standing rule).
  'cna-certification': {
    slug: 'cna-certification',
    name: 'CNA (Certified Nursing Assistant)',
    fullPrice: 2200,
    fundingEligible: true,
    depositAmount: 550,
    monthlyAmount: 550,
    durationWeeks: 6,
    credentialCount: 1,
    fundingSources: ['FSSA IMPACT', 'WIOA'],
    bnplEnabled: true,
  },
  'cna': {
    slug: 'cna',
    name: 'CNA (Certified Nursing Assistant)',
    fullPrice: 2200,
    fundingEligible: true,
    depositAmount: 550,
    monthlyAmount: 550,
    durationWeeks: 6,
    credentialCount: 1,
    fundingSources: ['FSSA IMPACT', 'WIOA'],
    bnplEnabled: true,
  },
  // Owner rulings, Dec 24, 2026: Manicurist, Cosmetology, and Esthetician
  // are each $6,000 with a $600 deposit + $100/week self-pay structure
  // (54 weekly payments after the deposit). Workforce-funded students are
  // never asked for a deposit (standing rule).
  'cosmetology-apprenticeship': {
    slug: 'cosmetology-apprenticeship',
    name: 'Cosmetology Apprenticeship',
    fullPrice: 6000,
    fundingEligible: false,
    depositAmount: 600,
    weeklyAmount: 100,
    durationWeeks: 52,
    credentialCount: 1,
    fundingSources: [],
    bnplEnabled: true,
  },
  'esthetician-apprenticeship': {
    slug: 'esthetician-apprenticeship',
    name: 'Esthetician Apprenticeship',
    fullPrice: 6000,
    fundingEligible: false,
    depositAmount: 600,
    weeklyAmount: 100,
    durationWeeks: 0,
    credentialCount: 1,
    fundingSources: [],
    bnplEnabled: true,
  },
  'nail-technician-apprenticeship': {
    slug: 'nail-technician-apprenticeship',
    name: 'Manicurist (Nail Technician) Apprenticeship',
    fullPrice: 6000,
    fundingEligible: false,
    depositAmount: 600,
    weeklyAmount: 100,
    durationWeeks: 0,
    credentialCount: 1,
    fundingSources: [],
    bnplEnabled: true,
  },
  'cdl-training': {
    slug: 'cdl-training',
    name: 'CDL (Commercial Driver License)',
    fullPrice: 5500,
    fundingEligible: true,
    depositAmount: 1925,
    durationWeeks: 4,
    credentialCount: 1,
    fundingSources: ['Workforce Ready Grant', 'WIOA'],
  },
  'phlebotomy-technician': {
    slug: 'phlebotomy-technician',
    name: 'Phlebotomy Technician',
    fullPrice: 1500,
    // Owner correction, Dec 24, 2026 (reconciliation vs production):
    // phlebotomy is self-pay only — no funding pathway and zero funded
    // enrollments on record.
    fundingEligible: false,
    depositAmount: 525,
    durationWeeks: 8,
    credentialCount: 1,
    fundingSources: [],
  },
  // Owner ruling, Dec 24, 2026: Drug Test Collection is $4,500 total —
  // Tuition $3,900 / Books $100 / Supplies & Materials $250 /
  // Tools & Equipment $50 / Certification Testing $150 (DATIA
  // Certified Professional Collector exam) / Other $50, Certificate of
  // Completion $0. Self-pay; no deposit or weekly installment has been
  // ruled for this program, so depositAmount stays null.
  'drug-test-collection': {
    slug: 'drug-test-collection',
    name: 'Drug Test Collection',
    fullPrice: 4500,
    fundingEligible: false,
    depositAmount: null,
    durationWeeks: 0,
    credentialCount: 1,
    fundingSources: [],
  },
  'medical-assistant': {
    slug: 'medical-assistant',
    name: 'Medical Assistant',
    fullPrice: 5000,
    fundingEligible: true,
    depositAmount: 1000,
    durationWeeks: 12,
    credentialCount: 2,
    fundingSources: ['Workforce Ready Grant', 'WIOA', 'Next Level Jobs'],
    bnplEnabled: true,
  },
  // Dec 13, 2026 (Elizabeth Greene): Diesel Mechanic's canonical record —
  // $5,500 tuition, partner-delivered, ASE T-Series exam prep, 12 weeks
  // (data/programs/diesel-mechanic.ts). Funding follows the verified
  // funding registry, which carries no Diesel record, so the program
  // presents as self-pay until a funding record is verified.
  'diesel-mechanic': {
    slug: 'diesel-mechanic',
    name: 'Diesel Mechanic',
    fullPrice: 5500,
    fundingEligible: false,
    depositAmount: 1925,
    durationWeeks: 12,
    credentialCount: 3,
    fundingSources: [],
  },
  // Dec 13, 2026 (Elizabeth Greene): Automotive Technician is its own
  // program in production data (one submitted application) and belongs in
  // this table, but NO evidenced price exists for it in any record — the
  // $9,500 on its live page is uncorrected production-row copy, and the
  // approved-course mapping records no Automotive price, credential, or
  // delivery model. fullPrice is therefore null (no invented figure) and
  // credentialCount 0 until the record is corrected and verified; the
  // correction itself is recorded in PRICE_CHANGE_LOG
  // (lib/store/platform-pricing.ts). durationWeeks carries the production
  // program record's 32 weeks, flagged here as unverified against any
  // approved record.
  'automotive-technician': {
    slug: 'automotive-technician',
    name: 'Automotive Technician',
    fullPrice: null,
    fundingEligible: false,
    depositAmount: null,
    durationWeeks: 32,
    credentialCount: 0,
    fundingSources: [],
  },
};

/**
 * Get pricing for a program by slug. Returns null if not found.
 */
export function getProgramPricing(slug: string): ProgramPricing | null {
  return PROGRAM_PRICING[slug] || null;
}
