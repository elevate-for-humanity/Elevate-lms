// @vitest-environment node
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  PLAY_NOTIFIED_EVENT,
  PLAY_RERUN_EVENT,
  PLAY_REVIEW_EVENT,
  buildInvictaJobFinishedNotification,
  canRerunInvictaRun,
  canReviewInvictaRun,
  isInvictaTerminalStatus,
  latestPlayReview,
  parsePlayReview,
  recordPlayReview,
} from '@/lib/invicta/play-review';

test('terminal vocabulary: only completed and failed are finished', () => {
  assert.ok(isInvictaTerminalStatus('completed'));
  assert.ok(isInvictaTerminalStatus('failed'));
  for (const status of ['planning', 'executing', 'running', 'blocked', 'pending', '', null, undefined]) {
    assert.ok(!isInvictaTerminalStatus(status as string), String(status));
  }
  assert.ok(canReviewInvictaRun('completed'));
  assert.ok(!canReviewInvictaRun('failed'));
  assert.ok(canRerunInvictaRun('failed'));
  assert.ok(!canRerunInvictaRun('completed'));
});

test('review events are append-only and latest wins', () => {
  assert.equal(PLAY_REVIEW_EVENT, 'invicta.job.reviewed');
  assert.equal(PLAY_RERUN_EVENT, 'invicta.play.rerun');
  assert.equal(PLAY_NOTIFIED_EVENT, 'invicta.play.notified');
  const rows = [
    { payload: { decision: 'rejected', source: 'google-play' }, created_at: '2026-12-28T00:02:00Z' },
    { payload: { decision: 'approved', source: 'google-play' }, created_at: '2026-12-28T00:01:00Z' },
    { payload: { decision: 'bogus' }, created_at: '2026-12-28T00:03:00Z' },
  ];
  // Newest-first input; the bogus row is skipped, the rejected row is latest valid.
  assert.deepEqual(latestPlayReview(rows), { decision: 'rejected', at: '2026-12-28T00:02:00Z' });
  assert.equal(latestPlayReview([]), null);
  assert.equal(latestPlayReview(null), null);
  assert.equal(parsePlayReview({ decision: 'approved' }, '2026-12-28T00:00:00Z')?.decision, 'approved');
  assert.equal(parsePlayReview({ decision: 'maybe' }, 'x'), null);
  assert.equal(parsePlayReview(null, 'x'), null);
});

test('recordPlayReview dedupes the same decision and appends a changed one', async () => {
  const inserted: Array<Record<string, unknown>> = [];
  const existing: Array<{ payload: unknown; created_at: unknown }> = [
    { payload: { decision: 'approved' }, created_at: '2026-12-28T00:01:00Z' },
  ];
  const db = {
    from(table: string) {
      assert.equal(table, 'studio_run_events');
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        limit: async () => ({ data: existing, error: null }),
        insert: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return { error: null };
        },
      };
      return chain;
    },
  };
  const duplicate = await recordPlayReview(db as never, { runId: 'r1', userId: 'u1', decision: 'approved' });
  assert.deepEqual(duplicate, { recorded: false, duplicate: true });
  assert.equal(inserted.length, 0);
  const changed = await recordPlayReview(db as never, { runId: 'r1', userId: 'u1', decision: 'rejected' });
  assert.deepEqual(changed, { recorded: true, duplicate: false });
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].event_type, PLAY_REVIEW_EVENT);
  assert.equal((inserted[0].payload as { decision: string }).decision, 'rejected');
});

test('job-finished notification payload points at the Play surface only', () => {
  const done = buildInvictaJobFinishedNotification({ id: 'run-1', goal: 'Build my site', status: 'completed' });
  assert.equal(done.title, 'Your Invicta job is done');
  assert.equal(done.url, '/apps/invicta/play');
  assert.equal(done.tag, 'invicta-job-run-1');
  assert.deepEqual(done.data, { runId: 'run-1', status: 'completed' });
  const failed = buildInvictaJobFinishedNotification({ id: 'run-2', goal: 'Fix checkout', status: 'failed' });
  assert.equal(failed.title, 'Your Invicta job needs attention');
  assert.ok(!/store|checkout|upgrade/.test(failed.url));
});
