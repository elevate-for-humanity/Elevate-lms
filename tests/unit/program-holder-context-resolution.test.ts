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
import { getProgramHolderContext, requireProgramHolder } from '@/lib/auth/require-program-holder';
import { requirePortalAccess } from '@/lib/auth/portal-access';
import { requireAdminClient } from '@/lib/supabase/admin';

/** Chainable stub whose maybeSingle() errors on multiple matches
 *  unless the query was limited first (PostgREST semantics). */
function rowQuery(rows: Array<Record<string, unknown>>) {
  const filters: Array<[string, unknown]> = [];
  const orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }> = [];
  let limited = false;
  const query: any = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => {
      orders.push({ column, ascending: options?.ascending !== false, nullsFirst: options?.nullsFirst });
      return query;
    },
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
      // Apply the recorded orderings (last-specified first so the first
      // .order() call is the primary sort key), like PostgREST.
      const sorted = [...matching];
      for (const { column, ascending, nullsFirst } of [...orders].reverse()) {
        sorted.sort((a, b) => {
          const av = a[column] as string | null | undefined;
          const bv = b[column] as string | null | undefined;
          if (av == null && bv == null) return 0;
          if (av == null) return nullsFirst ? -1 : 1;
          if (bv == null) return nullsFirst ? 1 : -1;
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return ascending ? cmp : -cmp;
        });
      }
      return { data: sorted[0] ?? null, error: null };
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

describe('resolveProgramHolderContext user_id fallback (via requireProgramHolder)', () => {
  it('resolves to the approved duplicate row instead of throwing PROGRAM_HOLDER_LOOKUP_UNAVAILABLE', async () => {
    // Duplicate program_holders rows for one user_id: a NEWER pending row
    // and an OLDER approved row. A bare .maybeSingle() on user_id errors
    // (PGRST116 in the stub above); the fallback must pick the approved
    // row — approved_at descending/nulls-last beats the pending row's
    // later created_at.
    const holderRows = [
      {
        id: 'holder-pending',
        user_id: 'holder-user',
        status: 'pending',
        approved_at: null,
        created_at: '2026-02-01T00:00:00.000Z',
        mou_signed: false,
        payout_status: 'not_started',
        mou_terminated: false,
        suspended_at: null,
        terminated_at: null,
        features: {},
      },
      {
        id: 'holder-approved',
        user_id: 'holder-user',
        status: 'approved',
        approved_at: '2026-01-15T00:00:00.000Z',
        created_at: '2026-01-01T00:00:00.000Z',
        mou_signed: true,
        payout_status: 'not_started',
        mou_terminated: false,
        suspended_at: null,
        terminated_at: null,
        features: {},
      },
    ];
    const db = {
      from: (table: string) => {
        if (table === 'program_holders') return rowQuery(holderRows);
        return rowQuery([]);
      },
    } as any;

    vi.mocked(requireAdminClient).mockResolvedValue(db as never);
    vi.mocked(requirePortalAccess).mockResolvedValue({
      isPlatformAdmin: false,
      user: { id: 'holder-user', email: 'holder@example.test' },
      profile: {
        id: 'holder-user',
        role: 'program_holder',
        full_name: 'Holder User',
        email: 'holder@example.test',
        program_holder_id: null,
        tenant_id: null,
        avatar_url: null,
        is_active: true,
        suspended: false,
      },
    } as never);

    await expect(requireProgramHolder()).resolves.toMatchObject({
      mode: 'holder',
      holderId: 'holder-approved',
      profile: { program_holder_id: 'holder-approved' },
    });
  });
});
