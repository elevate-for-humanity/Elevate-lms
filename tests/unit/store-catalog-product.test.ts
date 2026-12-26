import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ from: state.from }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  getAdminClient: async () => null,
}));

import { getCatalogProduct } from '@/lib/store/db';

describe('getCatalogProduct', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const builder = {
      select: state.select,
      eq: state.eq,
      maybeSingle: state.maybeSingle,
    };
    state.from.mockReturnValue(builder);
    state.select.mockReturnValue(builder);
    state.eq.mockReturnValue(builder);
    state.maybeSingle.mockResolvedValue({
      data: {
        id: 'b42450f3-c557-5d6e-98c9-921fba2afbec',
        slug: 'hvac-epa608-guided-practice-workbook',
        name: 'EPA 608 Refrigeration — Types I, II & III: Course + Workbook',
        description: 'Course + workbook',
        price: 182,
        price_cents: 18200,
        billing_type: 'one_time',
        license_type: 'single',
        features: [],
        apps_included: [],
        is_active: true,
      },
      error: null,
    });
  });

  it('reads the core product row without optional image/variant embeds', async () => {
    await expect(getCatalogProduct('hvac-epa608-guided-practice-workbook')).resolves.toMatchObject({
      id: 'b42450f3-c557-5d6e-98c9-921fba2afbec',
      slug: 'hvac-epa608-guided-practice-workbook',
      price: 18200,
      isActive: true,
    });
    expect(state.from).toHaveBeenCalledWith('products');
    expect(state.select).toHaveBeenCalledWith('*');
    expect(state.select).not.toHaveBeenCalledWith(expect.stringContaining('product_variants'));
    expect(state.eq).toHaveBeenCalledWith('slug', 'hvac-epa608-guided-practice-workbook');
    expect(state.eq).toHaveBeenCalledWith('is_active', true);
  });
});
