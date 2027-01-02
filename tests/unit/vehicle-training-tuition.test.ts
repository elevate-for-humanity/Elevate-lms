import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { loadProgramForPage } from '@/lib/programs/load-program-page';
import { GET } from '@/apps/marketing/app/api/programs/pricing/route';
import { programInstallmentTerms } from '@/lib/programs/installment-terms';
import { getStaticProgram } from '@/data/programs/index';

const fixture = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  error: null as { message: string } | null,
  tables: [] as string[],
  columns: [] as string[],
}));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/supabase/public', () => ({
  createPublicClient: () => ({
    from: (table: string) => {
      fixture.tables.push(table);
      const query = {
        select: (fields: string) => { fixture.columns.push(fields); return query; },
        eq: () => query,
        neq: () => query,
        abortSignal: () => query,
        maybeSingle: async () => ({ data: fixture.row, error: fixture.error }),
      };
      return query;
    },
  }),
}));

function quote(slug: string) {
  return GET(new NextRequest('https://www.elevateforhumanity.org/api/programs/pricing?slug=' + slug));
}

describe('Automotive and Diesel public tuition and invoice terms', () => {
  beforeEach(() => {
    fixture.tables = [];
    fixture.columns = [];
    fixture.error = null;
    fixture.row = null;
  });

  it.each([
    { slug: 'automotive-technician', title: 'Automotive Technician', weeks: 32, price: 9500, deposit: 237500 },
    { slug: 'diesel-mechanic', title: 'Diesel Mechanic', weeks: 12, price: 5500, deposit: 137500 },
  ])('matches page, calculator and scheduled invoice amounts for $slug', async ({ slug, title, weeks, price, deposit }) => {
    fixture.row = {
      slug, title, duration_weeks: weeks, price: price.toFixed(2), tuition: price + 1000,
      total_cost: price + 2000, enrollment_state: 'open',
    };
    const loaded = await loadProgramForPage(slug);
    expect(loaded?.program.selfPayCost).toBe('$' + price.toLocaleString('en-US'));
    expect(loaded?.program.durationWeeks).toBe(weeks);
    const response = await quote(slug);
    const data = await response.json();
    expect(data).toMatchObject({
      program_slug: slug, source: 'programs', tuition_cents: price * 100,
      deposit_min_cents: deposit, deposit_default_cents: deposit,
      payment_frequency: 'monthly', payment_weeks: 3, provider_deposit_url: null, provider_full_url: null,
    });
    expect(fixture.tables).toEqual(['programs', 'programs']);
    for (const fields of fixture.columns) {
      expect(fields.split(',')).toEqual(expect.arrayContaining(['price', 'tuition', 'total_cost']));
    }
    const terms = programInstallmentTerms(slug, data.tuition_cents);
    expect(terms.downPaymentCents).toBe(deposit);
    expect(terms.installmentCents).toBe(deposit);
    expect(terms.cadence).toBe(data.payment_frequency);
    expect(terms.installmentCount).toBe(data.payment_weeks);
    expect(deposit + terms.installmentCents * (terms.installmentCount - 1) + terms.finalInstallmentCents)
      .toBe(data.tuition_cents);
  });

  it('retains the Diesel curriculum and partner while following a changed catalog amount without changing the fallback', async () => {
    const slug = 'diesel-mechanic';
    fixture.row = { slug, title: 'Diesel Mechanic', price: '5732.25', tuition: '5500', total_cost: 9200 };
    const loaded = await loadProgramForPage(slug);
    expect(loaded?.synthesized).toBe(false);
    expect(loaded?.program.selfPayCost).toBe('$5,732.25');
    expect(loaded?.program.deliveredBy).toBe('Partner');
    expect(loaded?.program.curriculum).toEqual(getStaticProgram(slug)?.curriculum);
    expect(getStaticProgram(slug)?.selfPayCost).toBe('$5,500');
    expect(await (await quote(slug)).json()).toMatchObject({ tuition_cents: 573225, deposit_default_cents: 143307 });
  });

  it.each([
    { price: null, tuition: 5500, total_cost: 9200, expected: 550000 },
    { price: null, tuition: null, total_cost: '5500.00', expected: 550000 },
  ])('uses the checkout fallback order, with tuition $tuition and cost $total_cost', async ({ expected, ...fields }) => {
    const slug = 'automotive-technician';
    fixture.row = { slug, title: 'Automotive Technician', ...fields };
    expect((await loadProgramForPage(slug))?.program.selfPayCost).toBe('$5,500');
    expect(await (await quote(slug)).json()).toMatchObject({ tuition_cents: expected });
  });

  it('uses monthly terms during a real lookup error, independent of the twelve-week Diesel course', async () => {
    fixture.error = { message: 'offline' };
    expect((await loadProgramForPage('diesel-mechanic'))?.program.selfPayCost).toBe('$5,500');
    expect(await (await quote('diesel-mechanic')).json()).toMatchObject({
      source: 'static-program', tuition_cents: 550000, deposit_min_cents: 137500,
      payment_frequency: 'monthly', payment_weeks: 3,
    });
    expect((await quote('automotive-technician')).status).toBe(404);
  });

  it('uses no other price for an explicitly unpriced program and does not conflate the two courses', async () => {
    fixture.row = { slug: 'diesel-mechanic', title: 'Diesel Mechanic', price: 0, tuition: 5500, total_cost: 9200 };
    expect((await quote('diesel-mechanic')).status).toBe(404);
    expect((await loadProgramForPage('diesel-mechanic'))?.program.selfPayCost).toBe('Contact admissions');
    fixture.row = null;
    expect((await quote('diesel-mechanic')).status).toBe(404);
    expect(await loadProgramForPage('diesel-mechanic')).toBeNull();
  });
});
