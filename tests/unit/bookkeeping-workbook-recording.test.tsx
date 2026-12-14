// Save-and-reopen proof for the Bookkeeping workbook recording path.
//
// Why this test exists (Dec 14, 2026 trace): the unit suite tests the save
// hook against a mocked fetch (digital-workbook-save.test.tsx) and the API
// route against a mocked RPC (digital-workbook-api.test.ts), but nothing
// exercised the chain the learner actually depends on — real hook -> real
// route handler -> the save RPC's version semantics -> the loader's read
// shape -> reopened editor — outside the production e2e. This test wires
// the real hook to the real route POST handler, backed by an in-memory
// store that transcribes public.save_digital_workbook_section exactly as
// defined in supabase/migrations/20261028003222_digital_workbook_account_saves.sql:
//   * expected_version = 0 -> INSERT ... ON CONFLICT DO NOTHING; when the
//     conflict leaves no row to return, the function raises 40001.
//   * expected_version > 0 -> UPDATE ... WHERE version = expected; no
//     matching row raises 40001 (WORKBOOK_VERSION_CONFLICT).
//   * rows are keyed by (user_id, section_id), version starts at 1 and
//     increments on every accepted update.
// The reopened editor is seeded exactly the way loadMyDigitalWorkbook
// seeds it (the stored row for (user_id, section_id)).
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { useWorkbookSave } from '@/components/lms/useWorkbookSave';
import { emptyWorkbookAnswers, type WorkbookAnswers } from '@/lib/lms/workbook-validation';
import { BOOKKEEPING_WORKBOOK_SLUG } from '@/lib/lms/bookkeeping-workbook-contract';

const SECTION = '22222222-2222-4222-8222-222222222222';
const USER = 'current-user';

type StoredRow = {
  user_id: string;
  section_id: string;
  answers: Record<string, string>;
  reviewed: boolean;
  version: number;
  updated_at: string;
};

const harness = vi.hoisted(() => {
  const store = new Map<string, StoredRow>();
  const key = (userId: string, sectionId: string) => `${userId}:${sectionId}`;
  const sectionRow = {
    prompts: ['Practice prompt one', 'Practice prompt two', 'Practice prompt three'],
    workbook_id: 'bookkeeping-workbook',
    digital_workbooks: { slug: 'intuit-bookkeeping-guided-practice' },
  };
  const chain = (resolve: () => unknown) => {
    // Mirror real supabase-js (and digital-workbook-api.test.ts): the query
    // builder is itself thenable, maybeSingle() returns that same builder,
    // and overrideTypes() is what resolves the stored value — so both
    // `await ....maybeSingle()` and `await ....maybeSingle().overrideTypes()`
    // work against this node.
    const node: Record<string, unknown> = {
      select: () => node,
      eq: () => node,
      maybeSingle: () => node,
      overrideTypes: () => Promise.resolve(resolve()),
      then: (
        onFulfilled: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => Promise.resolve(resolve()).then(onFulfilled, onRejected),
    };
    return node;
  };
  const readRow = (userId: string, sectionId: string) => {
    const row = store.get(key(userId, sectionId));
    return row ? { ...row, answers: { ...row.answers } } : null;
  };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: { id: USER } }, error: null }),
    },
    from: (table: string) => {
      if (table === 'digital_workbook_sections')
        return chain(() => ({ data: sectionRow, error: null }));
      if (table === 'digital_workbook_responses')
        return chain(() => ({ data: readRow(USER, SECTION), error: null }));
      throw new Error(`Unexpected workbook table: ${table}`);
    },
    rpc: async (
      name: string,
      args: {
        p_section_id: string;
        p_answers: Record<string, string>;
        p_reviewed: boolean;
        p_expected_version: number;
      },
    ) => {
      if (name !== 'save_digital_workbook_section')
        throw new Error(`Unexpected RPC: ${name}`);
      const rowKey = key(USER, args.p_section_id);
      const existing = store.get(rowKey);
      if (args.p_expected_version === 0) {
        // INSERT ... ON CONFLICT DO NOTHING RETURNING *: an existing row
        // returns nothing, and the function raises the version conflict.
        if (existing) return { data: null, error: { code: '40001' } };
        const inserted: StoredRow = {
          user_id: USER,
          section_id: args.p_section_id,
          answers: { ...args.p_answers },
          reviewed: args.p_reviewed,
          version: 1,
          updated_at: '2026-12-14T00:00:00Z',
        };
        store.set(rowKey, inserted);
        return { data: [{ ...inserted, answers: { ...inserted.answers } }], error: null };
      }
      if (!existing || existing.version !== args.p_expected_version)
        return { data: null, error: { code: '40001' } };
      existing.answers = { ...args.p_answers };
      existing.reviewed = args.p_reviewed;
      existing.version += 1;
      existing.updated_at = '2026-12-14T00:00:00Z';
      return {
        data: [{ ...existing, answers: { ...existing.answers } }],
        error: null,
      };
    },
  };
  return { store, key, client };
});

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => harness.client }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({}) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));
vi.mock('@/lib/lms/workbook-staff-preview', () => ({
  isWorkbookStaffPreview: async () => false,
}));

import { POST } from '@/apps/lms/app/api/workbooks/sections/[sectionId]/route';

// Route the hook's fetch through the real API route handler, the way the
// deployed LMS does, so the test crosses the actual save boundary.
function routeFetch() {
  return vi.fn(async (url: string, init: RequestInit) => {
    const sectionId = String(url).split('/').pop()!;
    const request = new NextRequest(
      'https://app.elevateforhumanity.org/api/workbooks/sections/' + sectionId,
      {
        method: 'POST',
        headers: init.headers as HeadersInit,
        body: init.body as string,
      },
    );
    return POST(request, { params: Promise.resolve({ sectionId }) });
  });
}

/** The loader's read shape (loadMyDigitalWorkbook) for one section. */
function loaderInitial() {
  const row = harness.store.get(harness.key(USER, SECTION));
  if (!row) return undefined;
  return {
    section_id: row.section_id,
    answers: { ...row.answers },
    reviewed: row.reviewed,
    version: row.version,
    updated_at: row.updated_at,
  };
}

const completeWriting = (): WorkbookAnswers => ({
  notes: 'Debits increase asset accounts and decrease liability accounts.',
  practice1: 'I recorded the cash sale with a debit to Cash and credit to Revenue.',
  practice2: 'I posted the utility bill as a debit to Utilities Expense.',
  practice3: 'I reconciled the bank balance to the book balance for March.',
  nextGoal: 'Practice the month-end close checklist with my instructor.',
});

beforeEach(() => {
  harness.store.clear();
  vi.stubGlobal('fetch', routeFetch());
});

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe('Bookkeeping workbook recording (hook -> route -> store -> reopen)', () => {
  it('saves a first answer and shows it again after reopening', async () => {
    const first = renderHook(() => useWorkbookSave(SECTION, undefined, false, USER));
    act(() =>
      first.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'First recorded answer' },
        reviewed: false,
      }),
    );
    await act(async () => {
      expect(await first.result.current.save()).toBe(true);
    });
    expect(first.result.current.status).toBe('Saved to your account');
    const stored = harness.store.get(harness.key(USER, SECTION));
    expect(stored).toMatchObject({ reviewed: false, version: 1 });
    expect(stored?.answers).toEqual({
      ...emptyWorkbookAnswers(),
      notes: 'First recorded answer',
    });
    first.unmount();
    sessionStorage.clear();

    const reopened = renderHook(() =>
      useWorkbookSave(SECTION, loaderInitial(), false, USER),
    );
    expect(reopened.result.current.draft.answers.notes).toBe('First recorded answer');
    expect(reopened.result.current.status).toBe('Saved to your account');
  });

  it('records a completed chapter review and keeps it after reopening', async () => {
    const answers = completeWriting();
    const first = renderHook(() => useWorkbookSave(SECTION, undefined, false, USER));
    act(() => first.result.current.edit({ answers, reviewed: true }));
    await act(async () => {
      expect(await first.result.current.save()).toBe(true);
    });
    expect(harness.store.get(harness.key(USER, SECTION))).toMatchObject({
      reviewed: true,
      version: 1,
    });
    first.unmount();
    sessionStorage.clear();

    const reopened = renderHook(() =>
      useWorkbookSave(SECTION, loaderInitial(), false, USER),
    );
    expect(reopened.result.current.draft.reviewed).toBe(true);
    expect(reopened.result.current.draft.answers).toEqual(answers);
  });

  it('keeps the bookkeeping self-check when a later practice save omits it', async () => {
    const selfCheck = 'A trial balance proves total debits equal total credits.';
    const view = renderHook(() => useWorkbookSave(SECTION, undefined, false, USER));
    act(() =>
      view.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'Notes before the self-check' },
        reviewed: false,
      }),
    );
    await act(async () => {
      expect(await view.result.current.save()).toBe(true);
    });
    await act(async () => {
      expect(await view.result.current.submitSelfCheck(selfCheck)).toBe(true);
    });
    expect(harness.store.get(harness.key(USER, SECTION))).toMatchObject({ version: 2 });
    expect(harness.store.get(harness.key(USER, SECTION))?.answers.selfCheck).toBe(selfCheck);

    // A later ordinary save sends only the five writing fields; the route
    // must preserve the stored self-check on the same row version.
    act(() =>
      view.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'Notes edited after the self-check' },
        reviewed: false,
      }),
    );
    await act(async () => {
      expect(await view.result.current.save()).toBe(true);
    });
    const stored = harness.store.get(harness.key(USER, SECTION));
    expect(stored).toMatchObject({ version: 3 });
    expect(stored?.answers).toEqual({
      ...emptyWorkbookAnswers(),
      notes: 'Notes edited after the self-check',
      selfCheck,
    });
  });

  it('refuses a stale writer loudly and never overwrites the stored answers', async () => {
    const writer = renderHook(() => useWorkbookSave(SECTION, undefined, false, USER));
    act(() =>
      writer.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'Original saved answer' },
        reviewed: false,
      }),
    );
    await act(async () => {
      expect(await writer.result.current.save()).toBe(true);
    });
    act(() =>
      writer.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'Newer saved answer' },
        reviewed: false,
      }),
    );
    await act(async () => {
      expect(await writer.result.current.save()).toBe(true);
    });
    expect(harness.store.get(harness.key(USER, SECTION))).toMatchObject({ version: 2 });
    writer.unmount();
    sessionStorage.clear();

    // A second editor still holding the version-1 snapshot (an old tab)
    // must fail loudly instead of silently replacing the newer work.
    const staleInitial = {
      section_id: SECTION,
      answers: { ...emptyWorkbookAnswers(), notes: 'Original saved answer' },
      reviewed: false,
      version: 1,
      updated_at: '2026-12-14T00:00:00Z',
    };
    const stale = renderHook(() => useWorkbookSave(SECTION, staleInitial, false, USER));
    act(() =>
      stale.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'Stale tab overwrite attempt' },
        reviewed: false,
      }),
    );
    await act(async () => {
      expect(await stale.result.current.save()).toBe(false);
    });
    expect(stale.result.current.error).toBe(true);
    const stored = harness.store.get(harness.key(USER, SECTION));
    expect(stored).toMatchObject({ version: 2 });
    expect(stored?.answers.notes).toBe('Newer saved answer');
  });

  it('keeps the bookkeeping slug contract the self-check path depends on', () => {
    expect(BOOKKEEPING_WORKBOOK_SLUG).toBe('intuit-bookkeeping-guided-practice');
  });
});
