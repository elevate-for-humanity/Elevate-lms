import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createPublicClient } = vi.hoisted(() => ({ createPublicClient: vi.fn() }));

vi.mock('@/lib/supabase/public', () => ({ createPublicClient }));

import { loadProgramForPage } from '@/lib/programs/load-program-page';

function programQuery(result: { data: unknown; error: unknown }) {
  const query = {
    select: vi.fn(),
    eq: vi.fn(),
    neq: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.neq.mockReturnValue(query);
  return query;
}

describe('public program page availability', () => {
  beforeEach(() => {
    createPublicClient.mockReset();
  });

  it('uses the exact governed static record during a Supabase outage', async () => {
    const query = programQuery({ data: null, error: { message: 'upstream unavailable' } });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    const loaded = await loadProgramForPage('cdl-training');

    expect(loaded?.program.slug).toBe('cdl-training');
    expect(loaded?.synthesized).toBe(false);
  });

  it('resolves the peer-recovery alias to the canonical program', async () => {
    const query = programQuery({
      data: {
        slug: 'peer-recovery-specialist',
        title: 'Peer Recovery Specialist',
        short_description: 'Peer recovery support training.',
        description: 'Peer recovery support training.',
        category: 'Human Services',
        credential: null,
        duration_weeks: null,
        image_url: null,
        published: true,
        is_active: true,
        status: 'active',
      },
      error: null,
    });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    const loaded = await loadProgramForPage('peer-recovery');

    expect(loaded?.program.slug).toBe('peer-recovery-specialist');
  });

  it('resolves the nail and hvac-tech aliases to their canonical programs', async () => {
    const query = programQuery({
      data: {
        slug: 'nail-technician-apprenticeship',
        title: 'Nail Technician Apprenticeship',
        short_description: 'Nail technician training.',
        description: 'Nail technician training.',
        category: 'Beauty',
        credential: null,
        duration_weeks: null,
        image_url: null,
        published: true,
        is_active: true,
        status: 'active',
      },
      error: null,
    });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    await expect(loadProgramForPage('nail')).resolves.toMatchObject({
      program: { slug: 'nail-technician-apprenticeship' },
    });

    const hvacQuery = programQuery({
      data: {
        slug: 'hvac-technician',
        title: 'HVAC Technician',
        short_description: 'HVAC technician training.',
        description: 'HVAC technician training.',
        category: 'Skilled Trades',
        credential: null,
        duration_weeks: null,
        image_url: null,
        published: true,
        is_active: true,
        status: 'active',
      },
      error: null,
    });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(hvacQuery) });

    await expect(loadProgramForPage('hvac-tech')).resolves.toMatchObject({
      program: { slug: 'hvac-technician' },
    });
  });

  it('resolves aliases through the static outage fallback', async () => {
    createPublicClient.mockReturnValue(null);

    const loaded = await loadProgramForPage('nail');

    expect(loaded?.program.slug).toBe('nail-technician-apprenticeship');
    expect(loaded?.synthesized).toBe(false);
  });

  it('still returns null for an unknown slug with no alias', async () => {
    const query = programQuery({ data: null, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    await expect(loadProgramForPage('not-a-real-program')).resolves.toBeNull();
  });

  it('keeps a confirmed missing publication unavailable', async () => {
    const query = programQuery({ data: null, error: null });
    createPublicClient.mockReturnValue({ from: vi.fn().mockReturnValue(query) });

    await expect(loadProgramForPage('cdl-training')).resolves.toBeNull();
  });

  it('fails closed for an unknown slug when Supabase is unavailable', async () => {
    createPublicClient.mockReturnValue(null);

    await expect(loadProgramForPage('not-a-governed-program')).resolves.toBeNull();
  });

  it('never resurrects withdrawn bookkeeping through the static outage fallback', async () => {
    createPublicClient.mockReturnValue(null);
    await expect(loadProgramForPage('bookkeeping')).resolves.toBeNull();
  });
});
