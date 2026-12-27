/**
 * TUITION CONFIG — REFUND POLICY ONLY.
 *
 * History (contract audit, Dec 27, 2026): this module previously carried
 * its own program price tables and payment-plan shapes (PROGRAM_TUITION,
 * TUITION_PRODUCTS, and the TIER1/TIER2/TIER3A/TIER3B plan constants).
 * Those tables contradicted the owner's ruled terms — monthly splits for
 * barber/CNA/beauty where she ruled weekly terms, a $1,000 barber down
 * payment where the barber authority sets a $600 minimum, CDL at $5,200
 * where she ruled $5,500 — and nothing in the codebase imported them.
 * They were removed so no future flow can wire a superseded schedule in
 * by accident.
 *
 * The ruled sources of truth are:
 *  - Prices and deposits:        lib/programs/program-pricing.ts
 *  - Installment schedule shape: lib/programs/installment-terms.ts
 *  - Barber terms:               lib/barber/pricing.ts
 *  - Cosmetology terms:          lib/cosmetology/pricing.ts
 *  - Billing providers (QB+PP):  lib/billing/contracts.ts
 *
 * REFUND_POLICY below is the module's one live export (consumed by
 * components/enrollment/PaymentDisclosure.tsx) and is unchanged.
 */

// =============================================================================
// REFUND POLICY
// =============================================================================

export const REFUND_POLICY = {
  registrationFee: 150, // Non-refundable

  beforeProgramStart: {
    refundType: 'full_minus_fee' as const,
    processingDays: 10,
  },

  afterProgramStart: {
    refundType: 'prorated' as const,
    noRefundAfterPercent: 50,
    calculation: '(AmountPaid - RegistrationFee) × (1 - CompletionPercent)',
  },

  nonRefundableItems: [
    'Registration fee ($150)',
    'Materials/supplies already issued',
    'Certification exam fees already paid to third parties',
  ],
};
