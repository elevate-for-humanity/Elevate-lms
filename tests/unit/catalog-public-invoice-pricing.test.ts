import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';

const fixture = vi.hoisted(() => ({
  catalog: null as Record<string, unknown> | null,
  legacy: null as Record<string, unknown> | null,
  filters: [] as Array<[string, string, unknown]>,
}));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { fixture.filters.push([table, column, value]); return query; },
        maybeSingle: async () => ({ data: table === 'programs' ? fixture.catalog : fixture.legacy, error: null }),
      };
      return query;
    },
  }),
}));
vi.mock('@/data/programs/index', () => ({
  getStaticProgram: (slug: string) => slug === 'static-only-qa' ? {
    slug, title: 'Static QA', selfPayCost: '$5,000', depositAmount: '$1,750', durationWeeks: 8,
  } : null,
}));
import { GET } from '@/apps/marketing/app/api/programs/pricing/route';

const slug = 'catalog-only-qa';
const request = (program = slug) => new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug=' + program);
const legacy = { program_slug: slug, program_name: 'Legacy QA', tuition_cents: 500000, deposit_min_cents: 175000, deposit_default_cents: 175000, stripe_deposit_url: 'https://example.test/deposit', stripe_full_url: 'https://example.test/full' };
describe('public school invoice pricing authority', () => {
  beforeEach(() => { fixture.catalog = null; fixture.legacy = null; fixture.filters = []; });
  it('provides a valid confirmation response for a priced published catalog-only program', async () => {
    fixture.catalog = { title: 'Catalog QA', price: 5000, enrollment_state: 'open' };
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ program_slug: slug, source: 'programs', tuition_cents: 500000, deposit_min_cents: 125000, deposit_default_cents: getInitialProgramInvoiceCents(slug, 500000) });
    expect(fixture.filters).toEqual(expect.arrayContaining([['programs', 'published', true], ['programs', 'is_active', true]]));
  });
  it('prefers catalog tuition over stale legacy tuition and does not reuse stale provider links', async () => {
    fixture.catalog = { title: 'Catalog QA', price: 4000, enrollment_state: 'open' };
    fixture.legacy = legacy;
    expect(await (await GET(request())).json()).toMatchObject({ tuition_cents: 400000, deposit_default_cents: 100000, provider_deposit_url: null, provider_full_url: null });
  });
  it('quotes canonical invoice deposit while retaining separate legacy amounts, and never reuses provider links', async () => {
    fixture.catalog = { title: 'Catalog QA', price: 5000, enrollment_state: 'open' };
    fixture.legacy = legacy;
    // Payout unification (Dec 13, 2026): the Stripe account is closed and the
    // canonical enrollment checkout is the QuickBooks invoice flow, so the
    // display route never surfaces a legacy Stripe link — not even when the
    // legacy deposit happens to match the canonical deposit.
    expect(await (await GET(request())).json()).toMatchObject({ deposit_default_cents: 125000, legacy_deposit_default_cents: 175000, provider_deposit_url: null, provider_full_url: null });
  });
  it('normalizes legacy-only and static fallback quotes', async () => {
    fixture.legacy = legacy;
    expect(await (await GET(request())).json()).toMatchObject({ source: 'program_pricing', deposit_min_cents: 125000, deposit_default_cents: 125000, provider_deposit_url: null, provider_full_url: null });
    fixture.legacy = null;
    expect(await (await GET(request('static-only-qa'))).json()).toMatchObject({ source: 'static-program', deposit_min_cents: 125000, deposit_default_cents: 125000 });
  });
  it('does not use legacy price for a closed or explicitly unpriced catalog row', async () => {
    fixture.legacy = legacy;
    fixture.catalog = { title: 'Catalog QA', price: 5000, enrollment_state: 'closed' };
    expect((await GET(request())).status).toBe(404);
    fixture.catalog = { title: 'Catalog QA', price: 0, enrollment_state: 'open' };
    expect((await GET(request())).status).toBe(404);
  });
});
