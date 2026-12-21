// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  SELF_FILE_BASE_PRICE,
  SELF_FILE_FORM_CHARGES,
  SELF_FILE_TRANSMISSION_CHARGE,
  SELF_FILE_TRANSMISSION_FEE,
  quoteSelfFile,
} from '@/lib/tax-software/self-file-pricing';

// Canonical prices set by the owner on December 15, 2026
// (~/workspace/supersonic-fast-cash/PRICE-COMPARISON-2026-12-15.md):
// free simple federal preparation, state return $40, transmission $35
// per return — no return transmits for $0.
describe('self-file pricing (owner canonical table, Dec 15 2026)', () => {
  it('keeps base federal preparation free', () => {
    expect(SELF_FILE_BASE_PRICE).toBe(0);
    const quote = quoteSelfFile([]);
    expect(quote.basePrice).toBe(0);
    expect(quote.items).toEqual([]);
    expect(quote.total).toBe(0);
  });

  it('prices the state return at $40', () => {
    const state = SELF_FILE_FORM_CHARGES.find((c) => c.code === 'STATE_RETURN');
    expect(state?.price).toBe(40);
    const quote = quoteSelfFile(['state_return']);
    expect(quote.items.map((i) => i.code)).toEqual(['STATE_RETURN']);
    expect(quote.total).toBe(40);
  });

  it('declares a $35 per-return transmission fee', () => {
    expect(SELF_FILE_TRANSMISSION_FEE).toBe(35);
    expect(SELF_FILE_TRANSMISSION_CHARGE.code).toBe('TRANSMISSION');
    expect(SELF_FILE_TRANSMISSION_CHARGE.price).toBe(35);
  });

  it('charges transmission on every return, including a free federal return', () => {
    const quote = quoteSelfFile([]);
    expect(quote.transmissionFee).toBe(35);
    expect(quote.totalWithTransmission).toBe(35);
  });

  it('lands the free-lane state filer at $75 out the door ($40 state + $35 transmission)', () => {
    const quote = quoteSelfFile(['state_return']);
    expect(quote.total).toBe(40);
    expect(quote.totalWithTransmission).toBe(75);
  });

  it('adds transmission on top of preparation charges rather than inside them', () => {
    const quote = quoteSelfFile(['self_employment', 'schedule_se']);
    expect(quote.totalWithTransmission).toBe(quote.total + SELF_FILE_TRANSMISSION_FEE);
    expect(quote.items.some((i) => i.code === 'TRANSMISSION')).toBe(false);
  });
});
