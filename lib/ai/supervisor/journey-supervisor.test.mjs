/**
 * Journey Supervisor evaluator tests (Crew 3 item 5, Jan 2, 2027).
 * Run: node --test lib/ai/supervisor/journey-supervisor.test.mjs
 *
 * Pins the seven checks against ledger-shaped fixtures, including
 * the exact bf8bcf5a shape (signed by ZORA, row reads 'failed') that
 * the supervisor exists to name.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateJourneySupervision,
  resolveJourneyOwner,
} from './journey-supervisor.mjs';

const NOW = new Date('2027-01-02T05:00:00.000Z');
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60_000).toISOString();
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600_000).toISOString();

function repair(overrides = {}) {
  return {
    id: '11111111-2222-3333-4444-555555555555',
    status: 'patching',
    error_code: null,
    owner_agent: 'PARIS',
    release_sha: null,
    created_at: minutesAgo(30),
    updated_at: minutesAgo(5),
    ...overrides,
  };
}
const ownedEvents = [
  { event: 'owner-attribution', actor: 'PARIS', role: 'coordination', payload: { ownerAgent: 'PARIS' }, created_at: minutesAgo(20) },
];
const somePhases = [
  { phase: 'prepare', status: 'completed' },
  { phase: 'diagnose', status: 'completed' },
];

describe('evaluateJourneySupervision', () => {
  it('returns conforming for an owned, trailed, moving repair', () => {
    const v = evaluateJourneySupervision({
      repair: repair(), events: ownedEvents, phaseJobs: somePhases, compliance: [], now: NOW,
    });
    assert.equal(v.verdict, 'conforming');
    assert.deepEqual(v.deviations, []);
    assert.equal(v.owner, 'PARIS');
    assert.equal(v.ownerSource, 'owner-attribution');
  });

  it('names the bf8bcf5a shape: SIGNED_BUT_MARKED_FAILED', () => {
    const v = evaluateJourneySupervision({
      repair: repair({
        id: 'bf8bcf5a-0347-4b41-88be-775bc0617627',
        status: 'failed',
        error_code: 'PROTECTED_MERGE_COMPLETED_WITHOUT_MERGE_EVIDENCE',
        owner_agent: null,
        updated_at: '2027-01-02T03:45:09.381Z',
      }),
      events: ownedEvents,
      phaseJobs: [
        { phase: 'prepare', status: 'completed' },
        { phase: 'publish', status: 'completed' },
      ],
      compliance: [{ action: 'zora.verdict_signed', details: { repairId: 'bf8bcf5a-0347-4b41-88be-775bc0617627' }, created_at: '2027-01-02T04:14:35.716Z' }],
      now: NOW,
    });
    assert.equal(v.verdict, 'deviation');
    assert.deepEqual(v.deviations.map((d) => d.code), ['SIGNED_BUT_MARKED_FAILED']);
    assert.equal(v.signedCount, 1);
  });

  it('flags a repair with no owner anywhere in the ledger', () => {
    const v = evaluateJourneySupervision({
      repair: repair({ owner_agent: null }), events: [], phaseJobs: somePhases, compliance: [], now: NOW,
    });
    assert.ok(v.deviations.some((d) => d.code === 'NO_OWNER'));
  });

  it('falls back through lane-assignment, then the owner_agent column', () => {
    const laneOnly = resolveJourneyOwner(repair({ owner_agent: null }), [
      { event: 'lane-assignment', payload: { lane: 'ELLIE' } },
    ]);
    assert.deepEqual(laneOnly, { owner: 'ELLIE', source: 'lane-assignment' });
    const columnOnly = resolveJourneyOwner(repair({ owner_agent: 'ZORA' }), []);
    assert.deepEqual(columnOnly, { owner: 'ZORA', source: 'owner_agent' });
  });

  it('flags a moved repair with no stage trail', () => {
    const v = evaluateJourneySupervision({
      repair: repair(), events: ownedEvents, phaseJobs: [], compliance: [], now: NOW,
    });
    assert.ok(v.deviations.some((d) => d.code === 'STAGE_TRAIL_MISSING'));
  });

  it('does not flag a still-queued repair for a missing trail', () => {
    const v = evaluateJourneySupervision({
      repair: repair({ status: 'queued' }), events: ownedEvents, phaseJobs: [], compliance: [], now: NOW,
    });
    assert.ok(!v.deviations.some((d) => d.code === 'STAGE_TRAIL_MISSING'));
  });

  it('flags a supersession write-off by its exact error code', () => {
    const v = evaluateJourneySupervision({
      repair: repair({ status: 'failed', error_code: 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED' }),
      events: ownedEvents, phaseJobs: somePhases, compliance: [], now: NOW,
    });
    assert.ok(v.deviations.some((d) => d.code === 'SUPERSEDED_WRITE_OFF'));
  });

  it('flags the planner loop families', () => {
    for (const code of [
      'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION',
      'PARIS_PATCH_FAILED: PARIS_PLANNER_NO_PROGRESS',
    ]) {
      const v = evaluateJourneySupervision({
        repair: repair({ status: 'failed', error_code: code }),
        events: ownedEvents, phaseJobs: somePhases, compliance: [], now: NOW,
      });
      assert.ok(v.deviations.some((d) => d.code === 'PLANNER_LOOP'), code);
    }
  });

  it('flags verified-without-certificate and accepts verified-with-certificate', () => {
    const unsigned = evaluateJourneySupervision({
      repair: repair({ status: 'verified' }), events: ownedEvents, phaseJobs: somePhases, compliance: [], now: NOW,
    });
    assert.ok(unsigned.deviations.some((d) => d.code === 'VERIFIED_WITHOUT_CERTIFICATE'));
    const signed = evaluateJourneySupervision({
      repair: repair({ status: 'verified' }), events: ownedEvents, phaseJobs: somePhases,
      compliance: [{ action: 'zora.verdict_signed', details: {}, created_at: minutesAgo(3) }], now: NOW,
    });
    assert.equal(signed.verdict, 'conforming');
  });

  it('flags an active repair untouched for over six hours as stalled', () => {
    const v = evaluateJourneySupervision({
      repair: repair({ updated_at: hoursAgo(9) }), events: ownedEvents, phaseJobs: somePhases, compliance: [], now: NOW,
    });
    assert.ok(v.deviations.some((d) => d.code === 'STALLED'));
  });

  it('produces a stable state key for an unchanged state', () => {
    const input = { repair: repair(), events: ownedEvents, phaseJobs: somePhases, compliance: [], now: NOW };
    const a = evaluateJourneySupervision(input);
    const b = evaluateJourneySupervision({ ...input, now: new Date(NOW.getTime() + 60_000) });
    assert.equal(a.stateKey, b.stateKey);
  });
});
