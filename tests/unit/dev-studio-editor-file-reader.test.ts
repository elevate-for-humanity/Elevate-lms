import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createStudioEditorFileReader } from '../../lib/studio/editor-file-reader';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function file(path: string, content: string) {
  return { path, content, sha: 'a'.repeat(40) };
}

describe('Dev Studio editor file identity', () => {
  it('keeps drafts read-only pending and never pairs old content with a failed selection', async () => {
    const reader = createStudioEditorFileReader();
    const prior = file('old.ts', 'old content');
    let visible = prior;
    let failed = '';
    const result = deferred<typeof prior>();
    const next = reader.open('new.ts', () => result.promise, (value) => {
      if (value.file) visible = value.file;
      else failed = value.error;
    });
    expect(reader.isPending()).toBe(true);
    expect(visible).toEqual(prior);
    result.resolve(prior);
    await next;
    expect(reader.isPending()).toBe(false);
    expect(failed).toMatch(/requested file/);
    expect(visible).toEqual(prior);
  });

  it('ignores out-of-order success and failure after a newer selection', async () => {
    const reader = createStudioEditorFileReader();
    const slow = deferred<ReturnType<typeof file>>();
    const slowBad = deferred<null>();
    const applications: unknown[] = [];
    const settle = (result: unknown) => applications.push(result);
    const first = reader.open('first.ts', () => slow.promise, settle);
    const second = reader.open('second.ts', () => slowBad.promise, settle);
    const latest = file('latest.ts', 'latest content');
    await reader.open('latest.ts', async () => latest, settle);
    slow.resolve(file('first.ts', 'stale content'));
    slowBad.resolve(null);
    await Promise.all([first, second]);
    expect(applications).toEqual([{ file: latest }]);
    expect(reader.isPending()).toBe(false);
  });

  it('preserves the prior file after a read error and ignores completion after unmount', async () => {
    const reader = createStudioEditorFileReader();
    const applications: unknown[] = [];
    const settle = (result: unknown) => applications.push(result);
    await reader.open(
      'broken.ts',
      async () => {
        throw Error('Checkout request failed');
      },
      settle,
    );
    const slow = deferred<ReturnType<typeof file>>();
    const next = reader.open('delayed.ts', () => slow.promise, settle);
    reader.cancel();
    slow.resolve(file('delayed.ts', 'not mounted'));
    await next;
    expect(applications).toEqual([{ error: 'Checkout request failed' }]);
    expect(reader.isPending()).toBe(false);
  });

  it('accepts a legitimate untracked workspace file with an empty blob SHA', async () => {
    const reader = createStudioEditorFileReader();
    const draft = { path: 'draft.ts', content: '', sha: '' };
    const applications: unknown[] = [];
    await reader.open('draft.ts', async () => draft, (result) => applications.push(result));
    expect(applications).toEqual([{ file: draft }]);
  });
});

it('wires the editor and both write actions to the pending file read', () => {
  const source = readFileSync('components/studio/DevStudioEditorWorkspace.tsx', 'utf8');
  const selection = source.slice(
    source.indexOf('  async function loadFile'),
    source.indexOf('  async function saveFile'),
  );
  expect(selection.match(/setSelected\(/g)).toEqual(['setSelected(']);
  expect(selection.indexOf('setSelected(file.path)') > selection.indexOf('if (!file)')).toBe(true);
  expect(
    source.match(/if \(!selected \|\| loading \|\| fileReader\.isPending\(\)\) return;/g)?.length,
  ).toBe(2);
  expect(source).toMatch(/readOnly=\{busy \|\| staleEditor\}/);
  expect(source.match(/if \(staleEditor\) return;/g)?.length).toBe(2);
  expect(source).toMatch(/openedRevision !== commitSha/);
});
