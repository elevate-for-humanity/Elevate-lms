import { describe, it, expect } from 'vitest';
import { getBarberPricing } from '../lib/barber/pricing';

describe('Barber Apprenticeship Pricing', () => {
  it('should return correct pricing structure for new enrollments', () => {
    const pricing = getBarberPricing();
    
    expect(pricing.listPrice).toBe(6000);
    expect(pricing.depositAmount).toBe(600);
    expect(pricing.paymentPlan.weeklyAmount).toBe(100);
    expect(pricing.paymentPlan.totalWeeks).toBe(54);
    expect(pricing.payInFullDiscount).toBe(4980);
    
    // Ensure old incorrect text is not present
    expect(pricing.planText).not.toContain('28 weekly payments of $151.04');
    expect(pricing.planText).toContain('54 weekly payments of $100');
  });
});