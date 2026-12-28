import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';
import { downPaymentCents, programInstallmentNotes, programInstallmentTerms, publicInstallmentInput } from '@/lib/programs/installment-terms';

describe('canonical public installment selection', () => {
  const beauty = [
    ['barber-apprenticeship', 498000],
    ['cosmetology-apprenticeship', 600000],
    ['esthetician-apprenticeship', 600000],
    ['nail-technician-apprenticeship', 600000],
  ] as const;
  for (const [slug, tuition] of beauty) {
    it(`${slug} starts at $600 and agrees with invoice validation`, () => {
      const input = publicInstallmentInput(slug, tuition, null);
      expect(input).toBe('600');
      expect(programInstallmentTerms(slug, tuition, downPaymentCents(input)).downPaymentCents).toBe(60000);
      expect(getInitialProgramInvoiceCents(slug, tuition)).toBe(60000);
      expect(publicInstallmentInput(slug, tuition + 10000, null)).toBe('600');
    });
    it(`${slug} retains an explicit higher selection across refresh and rejects a lower one`, () => {
      const selection = { slug, value: '900.25' };
      expect(publicInstallmentInput(slug, tuition + 10000, selection)).toBe('900.25');
      expect(programInstallmentTerms(slug, tuition, downPaymentCents(selection.value)).downPaymentCents).toBe(90025);
      const low = publicInstallmentInput(slug, tuition, { slug, value: '599.99' });
      expect(() => programInstallmentTerms(slug, tuition, downPaymentCents(low))).toThrow();
    });
  }
  it('cna bills the owner-ruled $550 deposit and three monthly payments of $550', () => {
    // Owner ruling, Dec 27, 2026: $550 + 3 × $550 = the $2,200 tuition.
    for (const slug of ['cna', 'cna-certification']) {
      expect(getInitialProgramInvoiceCents(slug, 220000)).toBe(55000);
      expect(publicInstallmentInput(slug, 220000, null)).toBe('550');
      const terms = programInstallmentTerms(slug, 220000);
      expect(terms.downPaymentCents).toBe(55000);
      expect(terms.cadence).toBe('monthly');
      expect(terms.installmentCount).toBe(3);
      expect(terms.installmentCents).toBe(55000);
      expect(terms.finalInstallmentCents).toBe(55000);
      expect(terms.downPaymentCents + terms.installmentCents * terms.installmentCount).toBe(220000);
      expect(programInstallmentNotes(slug, 220000)).toContain('$550 deposit');
      expect(programInstallmentNotes(slug, 220000)).toContain('3 monthly invoices of $550');
    }
  });
  it('retains the 25 percent standard and caps small apprenticeship tuition', () => {
    expect(publicInstallmentInput('bookkeeping', 492501, null)).toBe('1231.26');
    expect(publicInstallmentInput('nail-technician-apprenticeship', 45000, null)).toBe('450');
  });
  it('does not inherit another program selection and does not hide invalid edits', () => {
    expect(publicInstallmentInput('nail-technician-apprenticeship', 600000, { slug: 'barber-apprenticeship', value: '900' })).toBe('600');
    expect(publicInstallmentInput('barber-apprenticeship', 498000, { slug: 'barber-apprenticeship', value: '' })).toBe('');
    expect(() => programInstallmentTerms('barber-apprenticeship', 498000, 600000)).toThrow();
  });
  it('uses the canonical input before and after fetch; no legacy deposit or BNPL seed', () => {
    const calculator = readFileSync('components/programs/PaymentPlanCalculator.tsx', 'utf8');
    const detail = readFileSync('components/programs/ProgramDetailPage.tsx', 'utf8');
    expect(calculator).toContain('publicInstallmentInput(programSlug, pricing?.tuition_cents ?? 0, selectedDownPayment)');
    expect(calculator).not.toMatch(/deposit_default_cents|Math\.ceil\(.*tuition.*\/ 4/);
    expect(calculator).toContain('if (active) setPricing(data)');
    expect(calculator).toContain('if (!active) return;');
    expect(calculator).toContain('if (!pricingConfirmed || !pricing || checkoutLoading !== null) return;');
    expect(calculator.match(/disabled=\{!pricingConfirmed \|\| checkoutLoading !== null\}/g)).toHaveLength(2);
    expect(calculator).toContain("data.source !== 'programs'");
    expect(detail).toContain('getInitialProgramInvoiceCents(p.slug, Math.round(selfPayNumeric * 100))');
    expect(detail).not.toContain('bnplDepositStart');
  });
});
