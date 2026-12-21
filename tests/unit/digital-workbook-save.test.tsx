import { act, renderHook, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useWorkbookSave } from '@/components/lms/useWorkbookSave';
import { emptyWorkbookAnswers, validWorkbookSave } from '@/lib/lms/workbook-validation';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
const initial = {
  section_id: 'section-one',
  answers: { ...emptyWorkbookAnswers(), notes: 'Previously saved' },
  reviewed: false,
  version: 3,
  updated_at: '2026-10-27T00:00:00Z',
};
const ok = (version: number) =>
  new Response(JSON.stringify({ section_id: 'section-one', version }), { status: 200 });

describe('Account workbook saving', () => {
  it('does not retry a failed self-check through navigation or normal autosave', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce(ok(4));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    await act(async () => {
      expect(await result.current.submitSelfCheck('Unconfirmed answer')).toBe(false);
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).answers.selfCheck).toBe('Unconfirmed answer');
    act(() => result.current.edit({
      answers: { ...emptyWorkbookAnswers(), notes: 'Independent notes' },
      reviewed: false,
    }));
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      expectedVersion: 3,
      answers: { notes: 'Independent notes' },
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).answers).not.toHaveProperty('selfCheck');
  });

  it('submits against the version returned by an ongoing notes save', async () => {
    let finishNotesSave!: (response: Response) => void;
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finishNotesSave = resolve; }))
      .mockResolvedValueOnce(ok(5));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() => result.current.edit({
      answers: { ...emptyWorkbookAnswers(), notes: 'Current notes' },
      reviewed: false,
    }));
    act(() => { void result.current.save(); });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      const submitted = result.current.submitSelfCheck('Confirmed answer');
      finishNotesSave(ok(4));
      expect(await submitted).toBe(true);
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      expectedVersion: 4,
      answers: { notes: 'Current notes', selfCheck: 'Confirmed answer' },
    });
  });

  it('flushes the final edit when dashboard navigation unmounts the editor', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(4));
    vi.stubGlobal('fetch', fetchMock);
    const view = renderHook(() => useWorkbookSave('section-one', initial, false, 'current-user'));
    act(() =>
      view.result.current.edit({
        ...view.result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'Save before leaving' },
      }),
    );
    view.unmount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).answers.notes).toBe('Save before leaving');
  });
  it('loads saved answers and persists clearing an answer, using its current version', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(4));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    expect(result.current.draft.answers.notes).toBe('Previously saved');
    act(() => result.current.edit({ answers: emptyWorkbookAnswers(), reviewed: true }));
    await act(async () => {
      await result.current.save();
    });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      answers: emptyWorkbookAnswers(),
      reviewed: true,
      expectedVersion: 3,
    });
    expect(fetchMock.mock.calls[0][1].headers['x-workbook-owner']).toBe('current-user');
    expect(result.current.status).toBe('Saved to your account');
  });
  it('serializes changes made while an earlier request is still saving', async () => {
    let resolveFirst!: (response: Response) => void;
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(ok(5));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'First edit' },
      }),
    );
    let saving!: Promise<boolean>;
    act(() => {
      saving = result.current.save();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'Latest edit' },
      }),
    );
    await act(async () => {
      resolveFirst(ok(4));
      await saving;
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      expectedVersion: 4,
      answers: { notes: 'Latest edit' },
    });
    expect(fetchMock.mock.calls[0][1].headers['x-workbook-owner']).toBe('current-user');
    expect(result.current.status).toBe('Saved to your account');
  });
  it('retains the draft and never claims saved on a failed connection; retry succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce(ok(4));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'Keep my work' },
      }),
    );
    await act(async () => {
      expect(await result.current.save()).toBe(false);
    });
    expect(result.current.error).toBe(true);
    expect(result.current.status).not.toBe('Saved to your account');
    expect(result.current.draft.answers.notes).toBe('Keep my work');
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(fetchMock.mock.calls[0][1].headers['x-workbook-owner']).toBe('current-user');
    expect(result.current.status).toBe('Saved to your account');
  });
  it('never overwrites newer work after a conflict; recovery re-reads but does not re-post', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: 'Newer answers exist' }), { status: 409 }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'My draft' },
      }),
    );
    await act(async () => {
      await result.current.save();
    });
    await act(async () => {
      await result.current.save();
    });
    // Exactly one POST ever happens — the local draft is never written over
    // the newer stored row. The second save may only re-read (GET) while
    // attempting a rebase, and here the read also fails, so it stays held.
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(result.current.error).toBe(true);
    expect(result.current.draft.answers.notes).toBe('My draft');
  });
  it('rebases disjoint edits onto the stored row after a version conflict and saves them', async () => {
    // Crystal Simms, Dec 19 2026: one surface saved a self-check (row
    // advanced to version 4) while the learner's practice typing sat in a
    // stale editor at version 3. The practice save conflicted and, under
    // the old latch, every later save silently short-circuited — the
    // practice work never reached the account. The fields are disjoint,
    // so the save must rebase and succeed with the typed work intact.
    const conflict = () =>
      new Response(
        JSON.stringify({ error: 'Newer answers were saved in another tab or device.', code: 'WORKBOOK_VERSION_CONFLICT' }),
        { status: 409 },
      );
    const storedRow = {
      section_id: 'section-one',
      version: 4,
      reviewed: false,
      updated_at: '2026-12-19T19:54:24Z',
      answers: { ...emptyWorkbookAnswers(), notes: 'Previously saved', selfCheck: 'I checked the equation balances.' },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(conflict())
      .mockResolvedValueOnce(new Response(JSON.stringify(storedRow), { status: 200 }))
      .mockResolvedValueOnce(ok(5));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'Previously saved', practice1: 'My journal entry' },
      }),
    );
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryBody = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(retryBody.expectedVersion).toBe(4);
    expect(retryBody.answers.practice1).toBe('My journal entry');
    expect(retryBody.answers.notes).toBe('Previously saved');
    expect(result.current.draft.answers.practice1).toBe('My journal entry');
    expect(result.current.status).toBe('Saved to your account');
    expect(result.current.error).toBe(false);
  });
  it('refuses to overwrite when the same field changed on the server', async () => {
    const conflict = () =>
      new Response(
        JSON.stringify({ error: 'Newer answers were saved in another tab or device.', code: 'WORKBOOK_VERSION_CONFLICT' }),
        { status: 409 },
      );
    const storedRow = {
      section_id: 'section-one',
      version: 4,
      reviewed: false,
      updated_at: '2026-12-19T20:00:00Z',
      answers: { ...emptyWorkbookAnswers(), notes: 'Newer notes from another tab' },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(conflict())
      .mockResolvedValue(new Response(JSON.stringify(storedRow), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'My draft' },
      }),
    );
    await act(async () => {
      expect(await result.current.save()).toBe(false);
    });
    const posts = fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(result.current.error).toBe(true);
    expect(result.current.draft.answers.notes).toBe('My draft');
  });
  it('can save writing after a review prerequisite fails, without bypassing review', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: 'Earlier review needed', code: 'WORKBOOK_REVIEW_PREREQUISITE' }),
          { status: 409 },
        ),
      )
      .mockResolvedValueOnce(ok(4));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        answers: { ...emptyWorkbookAnswers(), notes: 'Keep these answers' },
        reviewed: true,
      }),
    );
    await act(async () => {
      expect(await result.current.save()).toBe(false);
    });
    act(() => result.current.edit({ ...result.current.draft, reviewed: false }));
    await act(async () => {
      expect(await result.current.save()).toBe(true);
    });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).reviewed).toBe(false);
  });
  it('recovers a failed save after reopening in the same account and section', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const first = renderHook(() => useWorkbookSave('section-one', initial, false, 'current-user'));
    act(() =>
      first.result.current.edit({
        answers: { ...emptyWorkbookAnswers(), practice1: 'My unsaved practice response' },
        reviewed: false,
      }),
    );
    await act(async () => {
      await first.result.current.save();
    });
    first.unmount();
    await act(async () => {
      await Promise.resolve();
    });
    const second = renderHook(() => useWorkbookSave('section-one', initial, false, 'current-user'));
    expect(second.result.current.draft.answers.practice1).toBe('My unsaved practice response');
    const other = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'different-user'),
    );
    expect(other.result.current.draft.answers.practice1).toBe('');
  });
  it('offers a recovery copy without replacing a newer account version', () => {
    sessionStorage.setItem(
      'workbook-unsaved:current-user:section-one',
      JSON.stringify({
        answers: { ...emptyWorkbookAnswers(), notes: 'Old unsaved draft' },
        reviewed: false,
        expectedVersion: 2,
      }),
    );
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    expect(result.current.draft.answers.notes).toBe('Previously saved');
    expect(result.current.recoveryText).toContain('Old unsaved draft');
  });
  it('autosaves after typing and leaves read-only previews unchanged', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok(4));
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() =>
      useWorkbookSave('section-one', initial, false, 'current-user'),
    );
    act(() =>
      result.current.edit({
        ...result.current.draft,
        answers: { ...emptyWorkbookAnswers(), notes: 'Automatic save' },
      }),
    );
    await waitFor(() => expect(result.current.status).toBe('Saved to your account'), {
      timeout: 3000,
    });
    const preview = renderHook(() => useWorkbookSave('section-one', initial, true, 'current-user'));
    act(() => preview.result.current.edit({ answers: emptyWorkbookAnswers(), reviewed: true }));
    expect(preview.result.current.draft.answers.notes).toBe('Previously saved');
  });
});
describe('Workbook request validation', () => {
  const valid = { answers: emptyWorkbookAnswers(), reviewed: false, expectedVersion: 0 };
  it('accepts blank answers so deletions persist', () =>
    expect(validWorkbookSave(valid)).toBe(true));
  it('rejects arbitrary fields, nested objects, oversized text and invalid versions', () => {
    expect(validWorkbookSave({ ...valid, answers: { ...valid.answers, user_id: 'other' } })).toBe(
      false,
    );
    expect(validWorkbookSave({ ...valid, answers: { ...valid.answers, notes: {} } })).toBe(false);
    expect(
      validWorkbookSave({ ...valid, answers: { ...valid.answers, notes: 'x'.repeat(6001) } }),
    ).toBe(false);
    expect(validWorkbookSave({ ...valid, expectedVersion: -1 })).toBe(false);
  });
});

it('keeps a draft when a response does not advance the saved version', async () => {
  const send = vi.fn().mockResolvedValueOnce(ok(3)).mockResolvedValueOnce(ok(4));
  vi.stubGlobal('fetch', send);
  const { result } = renderHook(() => useWorkbookSave('section-one', initial, false, 'learner'));
  act(() => result.current.edit({ answers: { ...initial.answers, practice1: 'New work' }, reviewed: false }));
  await act(async () => { expect(await result.current.save()).toBe(false); });
  expect(sessionStorage.getItem('workbook-unsaved:learner:section-one')).toContain('New work');
  await act(async () => { expect(await result.current.save()).toBe(true); });
  expect(sessionStorage.getItem('workbook-unsaved:learner:section-one')).toBeNull();
});
