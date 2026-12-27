import { describe, it, expect } from 'vitest';
import {
  AUDIT_DEFENSE_PRODUCT,
  initialEnrollmentStatus,
  validateAuditDefenseClaim,
} from '@/lib/tax-software/audit-defense';

describe('audit-defense product', () => {
  it('ships unpriced and inactive — the price is the owner\u2019s ruling', () => {
    expect(AUDIT_DEFENSE_PRODUCT.priceCents).toBeNull();
    expect(AUDIT_DEFENSE_PRODUCT.salesActive).toBe(false);
  });

  it('records new enrollments as reservations while unpriced', () => {
    expect(initialEnrollmentStatus()).toBe('reserved_unpriced');
  });

  it('accepts a complete notice claim', () => {
    const claim = validateAuditDefenseClaim({
      noticeType: 'cp_notice',
      noticeDate: '2026-11-02',
      description: 'The IRS says my refund was reduced because of a math error.',
    });
    expect('error' in claim).toBe(false);
  });

  it('rejects an unknown notice type and a vague description', () => {
    expect(
      'error' in
        validateAuditDefenseClaim({
          noticeType: 'summons',
          noticeDate: '2026-11-02',
          description: 'The IRS says my refund was reduced.',
        }),
    ).toBe(true);
    expect(
      'error' in
        validateAuditDefenseClaim({
          noticeType: 'examination',
          noticeDate: '2026-11-02',
          description: 'a letter',
        }),
    ).toBe(true);
  });

  it('rejects a malformed notice date', () => {
    expect(
      'error' in
        validateAuditDefenseClaim({
          noticeType: 'penalty_notice',
          noticeDate: 'Nov 2 2026',
          description: 'The IRS assessed a late filing penalty.',
        }),
    ).toBe(true);
  });
});
