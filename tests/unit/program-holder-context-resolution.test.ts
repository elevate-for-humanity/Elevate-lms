// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

/**
 * Regression test for the Dec 20, 2026 holder-resolution alignment
 * (diagnosis §1a): getProgramHolderContext honored only
 * profiles.program_holder_id while the main resolver also falls back
 * to program_holders.user_id. The helper now uses the same two-key
 * resolution, with a duplicate-tolerant fallback read.
 */
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
}));
vi.mock('@/lib/auth/portal-access', () => ({ requirePortalAccess: vi.fn() }));
vi.mock('@/lib/admin/portal-preview', () => ({
  resolvePortalPreviewSubject: vi.fn(async () => ({ previewing: false, userId: null })),
}));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: vi.fn() }));
vi.mock('@/lib/program-holder/profile-photo', () => ({
  resolveProgramHolderPhoto: vi.fn(async () => null),
}));
import { getProgramHolderContext } from '@/lib/auth/require-program-holder';

/** Chainable stub whose maybeSingle() errors on multiple matches
 *  unless the query was limited first (PostgREST semantics). */
function rowQuery(rows: Array<Record<string, unknown>>) {
  const filters: Array<[string, unknown]> = [];
  let limited = false;
  const query: any = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    order: () => query,
    limit: () => {
      limited = true;
      return query;
    },
    maybeSingle: async () => {
      const matching = rows.filter((row) =>
        filters.every(([column, value]) => row[column] === value),
      );
      if (matching.length > 1 && !limited) {
        return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } };
      }
      return { data: matching[0] ?? null, error: null };
    },
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return query;
}

function fixtureDb(profile: Record<string, unknown>) {
  return {
    from: (table: string) => {
      if (table === 'profiles') return rowQuery([profile]);
      if (table === 'program_holders') {
        // Duplicate holder rows for the same user_id.
        return rowQuery([
          { id: 'holder-1', user_id: 'holder-user', features: {} },
          { id: 'holder-2', user_id: 'holder-user', features: {} },
        ]);
      }
      return rowQuery([]);
    },
  } as any;
}

describe('getProgramHolderContext resolution', () => {
  it('uses profiles.program_holder_id when present', async () => {
    const db = fixtureDb({ id: 'holder-user', role: 'program_holder', program_holder_id: 'holder-9' });
    // holder-9 is not in the program_holders fixture; resolveProgramIds
    // reads features for it and gets no row, which must not break us.
    await expect(getProgramHolderContext(db, 'holder-user')).resolves.toMatchObject({
      holderId: 'holder-9',
    });
  });

  it('falls back to program_holders.user_id when the profile link is missing, tolerating duplicates', async () => {
    const db = fixtureDb({ id: 'holder-user', role: 'program_holder', program_holder_id: null });
    await expect(getProgramHolderContext(db, 'holder-user')).resolves.toMatchObject({
      holderId: 'holder-1',
    });
  });

  it('returns null when neither key resolves a holder', async () => {
    const db = {
      from: (table: string) =>
        rowQuery(table === 'profiles' ? [{ id: 'someone', role: 'student', program_holder_id: null }] : []),
    } as any;
    await expect(getProgramHolderContext(db, 'someone')).resolves.toBeNull();
  });
});
