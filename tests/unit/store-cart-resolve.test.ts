import { describe, expect, it } from 'vitest';
import {
  isIndividualAppCartProduct,
  parseIndividualAppCartProduct,
  resolveCartAddParam,
} from '@/lib/store/resolve-cart-add';

describe('resolveCartAddParam', () => {
  it('resolves individual app shorthand add links', () => {
    const product = resolveCartAddParam('website-builder-pro');
    expect(product).not.toBeNull();
    expect(product?.name).toContain('Website Builder');
    expect(product?.price).toBe(79);
    expect(product?.id).toBe('individual:website-builder:professional');
  });

  it('resolves workbook slugs from catalog', () => {
    const product = resolveCartAddParam('prestige-elevation-barbering-workbook');
    expect(product?.slug).toBe('prestige-elevation-barbering-workbook');
  });

  it('fails closed on out-of-stock legacy entries (store audit F1)', () => {
    // lib/store/products carries the legacy HVAC workbook at inStock:false;
    // a ?add= link must not put a not-for-sale product in the cart.
    expect(resolveCartAddParam('hvac-technician-workbook')).toBeNull();
  });

  it('parses individual cart product ids', () => {
    expect(isIndividualAppCartProduct('individual:grants:starter')).toBe(true);
    expect(parseIndividualAppCartProduct('individual:grants:starter')).toEqual({
      appSlug: 'grants',
      planId: 'starter',
    });
  });
});
