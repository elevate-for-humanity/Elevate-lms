import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createPublicClient } = vi.hoisted(() => ({ createPublicClient: vi.fn() }));

vi.mock('@/lib/supabase/public', () => ({ createPublicClient }));

import { loadProgramForPage } from '@/lib/programs/load-program-page';

// Dec 13, 2026: 'automotive-technician' was a registry ghost — no program
// record — whose public page sold an invented $9,500 program. Elizabeth
// directed it be repointed to its documented equivalent, Diesel Mechanic.
// The [program] page permanent-redirects whenever the loaded program's
// slug differs from the requested slug, so the loader resolving the alias
// to the canonical program is what turns the ghost URL into a redirect.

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

const dieselRow = {
  slug: 'diesel-mechanic',
  title: 'Diesel Mechanic',
  description: 'Diesel mechanic training',
  short_description: null,
  credential: null,
  duration_weeks: 12,
  estimated_weeks: null,
  tuition: 5500,
  image_url: null,
  category: 'trades',
  published: true,
  is_active: true,
  status: 'active',
};

describe('program page alias resolution (automotive ghost repoint)', () => {
  beforeEach(() => {
    createPublicClient.mockReset();
  });

  it('resolves automotive-technician to the diesel-mechanic program', async () => {
    const query = programQuery({ data: dieselRow, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    const loaded = await loadProgramForPage('automotive-technician');

    expect(loaded).not.toBeNull();
    expect(loaded?.program.slug).toBe('diesel-mechanic');
    const slugLookups = query.eq.mock.calls
      .filter(([column]) => column === 'slug')
      .map(([, value]) => value);
    expect(slugLookups).toContain('diesel-mechanic');
    expect(slugLookups).not.toContain('automotive-technician');
  });

  it('keeps a confirmed missing canonical program unavailable under the alias', async () => {
    const query = programQuery({ data: null, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    await expect(loadProgramForPage('automotive-technician')).resolves.toBeNull();
  });
});
