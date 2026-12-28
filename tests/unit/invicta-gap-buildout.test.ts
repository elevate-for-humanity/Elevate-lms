// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { applySelectedHunks, parseUnifiedPatch } from '@/lib/invicta/diff';
import {
  hunkDecisionKey,
  latestHunkDecisions,
  latestHunksApplied,
  parseHunkDecision,
  parseHunksApplied,
} from '@/lib/invicta/hunk-review';

/**
 * Invicta gap build-out (Dec 27, 2026) — the pure, deterministic
 * pieces of per-hunk review: unified-patch parsing, strict
 * selected-hunk application (the operation that rewrites a staged
 * branch with only the changes the customer kept), and the decision
 * ledger's parse/latest-wins rules. Serving behavior (the compare
 * read, the apply commit, the streaming chat) is exercised live.
 */

const BASE = [
  'line one',
  'line two',
  'line three',
  'line four',
  'line five',
  'line six',
  'line seven',
  'line eight',
  'line nine',
  'line ten',
  '',
].join('\n');

const PATCH = [
  '@@ -1,4 +1,4 @@',
  ' line one',
  '-line two',
  '+line TWO',
  ' line three',
  ' line four',
  '@@ -8,3 +8,3 @@',
  ' line eight',
  '-line nine',
  '+line NINE',
  ' line ten',
].join('\n');

describe('parseUnifiedPatch', () => {
  it('parses hunks with their positions and line kinds', () => {
    const hunks = parseUnifiedPatch(PATCH);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ index: 0, oldStart: 1, oldCount: 4, newStart: 1, newCount: 4 });
    expect(hunks[1]).toMatchObject({ index: 1, oldStart: 8, oldCount: 3, newStart: 8, newCount: 3 });
    expect(hunks[0].lines.map((line) => line.kind)).toEqual([
      'context',
      'remove',
      'add',
      'context',
      'context',
    ]);
  });

  it('parses an added-file patch (old side starts at 0)', () => {
    const hunks = parseUnifiedPatch('@@ -0,0 +1,3 @@\n+alpha\n+beta\n+gamma');
    expect(hunks).toHaveLength(1);
    expect(hunks[0]).toMatchObject({ oldStart: 0, oldCount: 0, newStart: 1, newCount: 3 });
  });
});

describe('applySelectedHunks', () => {
  it('applying every hunk reproduces the new content', () => {
    const hunks = parseUnifiedPatch(PATCH);
    const result = applySelectedHunks(BASE, hunks, new Set([0, 1]));
    expect(result).toBe(BASE.replace('line two', 'line TWO').replace('line nine', 'line NINE'));
  });

  it('a rejected hunk keeps the base lines and drops its additions', () => {
    const hunks = parseUnifiedPatch(PATCH);
    const result = applySelectedHunks(BASE, hunks, new Set([0]));
    expect(result).toBe(BASE.replace('line two', 'line TWO'));
    expect(result).toContain('line nine');
  });

  it('builds a created file from nothing, and un-builds it when fully rejected', () => {
    const hunks = parseUnifiedPatch('@@ -0,0 +1,3 @@\n+alpha\n+beta\n+gamma');
    expect(applySelectedHunks('', hunks, new Set([0]))).toBe('alpha\nbeta\ngamma\n');
    expect(applySelectedHunks('', hunks, new Set())).toBe('');
  });

  it('preserves a missing trailing newline through the marker lines', () => {
    const patch = [
      '@@ -1,2 +1,2 @@',
      ' first',
      '-last',
      '\\ No newline at end of file',
      '+final',
      '\\ No newline at end of file',
    ].join('\n');
    const hunks = parseUnifiedPatch(patch);
    expect(applySelectedHunks('first\nlast', hunks, new Set([0]))).toBe('first\nfinal');
    expect(applySelectedHunks('first\nlast', hunks, new Set())).toBe('first\nlast');
  });

  it('fails closed when the base does not match the patch', () => {
    const hunks = parseUnifiedPatch(PATCH);
    expect(() => applySelectedHunks('different\ncontent\nhere\n', hunks, new Set([0, 1]))).toThrow(
      'DIFF_APPLY_MISMATCH',
    );
  });
});

const HEAD = 'a'.repeat(40);
const OTHER_HEAD = 'b'.repeat(40);
const row = (payload: unknown, created_at: string) => ({ payload, created_at });

describe('hunk decision ledger parsing', () => {
  it('parses a well-formed decision and rejects malformed ones', () => {
    expect(
      parseHunkDecision(
        { path: 'src/a.ts', hunkIndex: 2, head: HEAD, decision: 'rejected' },
        '2026-12-27T00:00:00Z',
      ),
    ).toMatchObject({ path: 'src/a.ts', hunkIndex: 2, decision: 'rejected' });
    expect(parseHunkDecision({ path: 'src/a.ts', hunkIndex: -1, head: HEAD, decision: 'kept' }, '')).toBeNull();
    expect(parseHunkDecision({ path: 'src/a.ts', hunkIndex: 0, head: 'short', decision: 'kept' }, '')).toBeNull();
    expect(parseHunkDecision({ path: 'src/a.ts', hunkIndex: 0, head: HEAD, decision: 'maybe' }, '')).toBeNull();
    expect(parseHunkDecision(null, '')).toBeNull();
  });

  it('latest decision wins per hunk, and only for the head being viewed', () => {
    const rows = [
      row({ path: 'src/a.ts', hunkIndex: 0, head: HEAD, decision: 'kept' }, '2026-12-27T02:00:00Z'),
      row({ path: 'src/a.ts', hunkIndex: 0, head: HEAD, decision: 'rejected' }, '2026-12-27T01:00:00Z'),
      row({ path: 'src/a.ts', hunkIndex: 1, head: OTHER_HEAD, decision: 'rejected' }, '2026-12-27T03:00:00Z'),
    ];
    const decisions = latestHunkDecisions(rows, HEAD);
    expect(decisions.size).toBe(1);
    expect(decisions.get(hunkDecisionKey('src/a.ts', 0))?.decision).toBe('kept');
  });
});

describe('hunks-applied ledger parsing', () => {
  it('parses a well-formed applied state and rejects malformed ones', () => {
    const state = parseHunksApplied(
      {
        commit: HEAD,
        parent: OTHER_HEAD,
        files: [{ path: 'src/a.ts', blobSha: HEAD }, { path: 'src/b.ts', blobSha: null }],
        rejectedHunks: 2,
      },
      '2026-12-27T00:00:00Z',
    );
    expect(state?.files).toHaveLength(2);
    expect(state?.files[1].blobSha).toBeNull();
    expect(
      parseHunksApplied({ commit: HEAD, parent: OTHER_HEAD, files: [], rejectedHunks: 1 }, ''),
    ).toBeNull();
    expect(
      parseHunksApplied(
        { commit: HEAD, parent: OTHER_HEAD, files: [{ path: 'x', blobSha: 'zz' }], rejectedHunks: 1 },
        '',
      ),
    ).toBeNull();
  });

  it('latestHunksApplied returns the first parseable row, newest first', () => {
    const rows = [
      row({ commit: 'junk' }, '2026-12-27T03:00:00Z'),
      row(
        { commit: HEAD, parent: OTHER_HEAD, files: [{ path: 'x', blobSha: HEAD }], rejectedHunks: 1 },
        '2026-12-27T02:00:00Z',
      ),
    ];
    expect(latestHunksApplied(rows)?.commit).toBe(HEAD);
    expect(latestHunksApplied([])).toBeNull();
  });
});
