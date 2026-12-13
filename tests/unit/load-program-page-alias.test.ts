import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createPublicClient } = vi.hoisted(() => ({ createPublicClient: vi.fn() }));

vi.mock('@/lib/supabase/public', () => ({ createPublicClient }));

import { loadProgramForPage } from '@/lib/programs/load-program-page';

// Dec 7, 2026 registry dedupe: legacy slugs in PROGRAM_SLUG_ALIASES resolve
// to their canonical program before lookup, and the [program] page
// permanent-redirects whenever the loaded program's slug differs from the
// requested slug.
//
// Dec 13, 2026 correction: 'automotive-technician' is NOT an alias. It is
// its own program in production data (Elizabeth Greene, Dec 13, 2026) and
// was briefly repointed to Diesel Mechanic the same morning; she reversed
// that. The loader must query the automotive slug itself and return the
// automotive program.

function programQuery(result: { data: unknown; error: unknown }) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    neq: vi.fn(),
    abortSignal: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.neq.mockReturnValue(query);
  query.abortSignal.mockReturnValue(query);
  return query;
}

function slugLookups(query: ReturnType<typeof programQuery>): unknown[] {
  return query.eq.mock.calls
    .filter(([column]) => column === 'slug')
    .map(([, value]) => value);
}

const phlebotomyRow = {
  slug: 'phlebotomy',
  title: 'Phlebotomy',
  description: 'Phlebotomy training',
  short_description: null,
  credential: null,
  duration_weeks: 8,
  estimated_weeks: null,
  tuition: null,
  image_url: null,
  category: 'healthcare',
  published: true,
  is_active: true,
  status: 'active',
};

const automotiveRow = {
  slug: 'automotive-technician',
  title: 'Automotive Technician',
  description: 'Automotive technician training',
  short_description: null,
  credential: null,
  duration_weeks: 32,
  estimated_weeks: null,
  tuition: 9500,
  image_url: null,
  category: 'trades',
  published: true,
  is_active: true,
  status: 'active',
};

describe('program page alias resolution', () => {
  beforeEach(() => {
    createPublicClient.mockReset();
  });

  it('resolves a Dec 7 legacy alias (nha-phlebotomy) to the canonical program', async () => {
    const query = programQuery({ data: phlebotomyRow, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    const loaded = await loadProgramForPage('nha-phlebotomy');

    expect(loaded).not.toBeNull();
    expect(loaded?.program.slug).toBe('phlebotomy');
    expect(slugLookups(query)).toContain('phlebotomy');
    expect(slugLookups(query)).not.toContain('nha-phlebotomy');
  });

  it('loads automotive-technician as its own program, never as diesel-mechanic', async () => {
    const query = programQuery({ data: automotiveRow, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    const loaded = await loadProgramForPage('automotive-technician');

    expect(loaded).not.toBeNull();
    expect(loaded?.program.slug).toBe('automotive-technician');
    expect(slugLookups(query)).toContain('automotive-technician');
    expect(slugLookups(query)).not.toContain('diesel-mechanic');
  });

  it('keeps a confirmed missing canonical program unavailable under the alias', async () => {
    const query = programQuery({ data: null, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    await expect(loadProgramForPage('nha-phlebotomy')).resolves.toBeNull();
  });
});
