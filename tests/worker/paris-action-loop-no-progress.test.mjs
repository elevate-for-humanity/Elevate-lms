import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CONSECUTIVE_NO_PROGRESS_TURNS,
  PARIS_PLANNER_NO_PROGRESS,
  plannerProgressMarkers,
  turnMadeProgress,
  nextNoProgressStreak,
  plannerNoProgressGate,
} from '../../lib/devstudio/paris-action-loop.mjs';

// These tests simulate the planner loop's no-progress wiring exactly as
// paris-code-engineer.ts performs it: before each turn the gate is
// consulted with the persisted streak; after each turn the streak is
// recomputed from the progress markers the turn left behind. The
// simulated session state is the same shape the checkpoint persists.

const SHA = 'a'.repeat(40);

function freshSession() {
  return {
    writes: 0,
    changedFiles: new Set(),
    verifiedSourceExcerpts: [],
    verifiedReadPaths: [],
    goalPartsAddressed: new Set(),
    noProgressTurns: 0,
  };
}

function markers(session) {
  return plannerProgressMarkers(session);
}

// One executed turn. `effect` mutates the session the way the real
// action dispatch would; `deferred` marks an infrastructure deferral
// (no planner action was ever taken).
function runTurn(session, effect, {deferred = false} = {}) {
  const before = markers(session);
  effect?.(session);
  session.noProgressTurns = nextNoProgressStreak(session.noProgressTurns, {
    madeProgress: turnMadeProgress(before, markers(session)),
    deferred,
  });
}

function readApplicationFile(path) {
  return (session) => {
    session.verifiedSourceExcerpts = [...session.verifiedSourceExcerpts,
      {path, sha: SHA, excerpt: 'export const value = 1;'}];
    session.verifiedReadPaths = [...session.verifiedReadPaths, path];
  };
}

test('a simulated no-progress run settles with PARIS_PLANNER_NO_PROGRESS at the bound, not at MAX_TURNS', () => {
  const session = freshSession();
  let turnsExecuted = 0;
  let settledCode = null;
  // The historical burn: heterogeneous non-progress turns — an empty
  // search, a blocked replace with a freshly varied anchor, a read of
  // a non-application file, a rejected read. None grows a marker.
  const noProgressEffects = [
    () => {}, // search with no new discovery
    () => {}, // REPLACE BLOCKED (varied anchor, fresh edit-budget key)
    (s) => { // reading a test file is not application-source progress
      s.verifiedSourceExcerpts = [...s.verifiedSourceExcerpts,
        {path: 'tests/worker/some.test.mjs', sha: SHA, excerpt: 'test'}];
      s.verifiedReadPaths = [...s.verifiedReadPaths, 'tests/worker/some.test.mjs'];
    },
    () => {}, // rejected (guessed) read: feedback only
  ];
  for (let turn = 0; turn < 40; turn += 1) {
    if (plannerNoProgressGate(session).decision === 'settle') {
      settledCode = PARIS_PLANNER_NO_PROGRESS;
      break;
    }
    runTurn(session, noProgressEffects[turn % noProgressEffects.length]);
    turnsExecuted += 1;
  }
  assert.equal(settledCode, 'PARIS_PLANNER_NO_PROGRESS');
  // The cutoff fires after exactly the bounded streak — 8 executed
  // turns, and the 9th turn's inference is never spent (the old loop
  // burned all 40 and settled with a generic prose string).
  assert.equal(turnsExecuted, MAX_CONSECUTIVE_NO_PROGRESS_TURNS);
  assert.equal(session.noProgressTurns, MAX_CONSECUTIVE_NO_PROGRESS_TURNS);
});

test('a run that makes progress never trips the cutoff', () => {
  const session = freshSession();
  // Seven no-progress turns (one short of the bound), then a new
  // verified application read resets the streak; later a committed
  // write resets it again. 40 turns run with no settle.
  for (let turn = 0; turn < 40; turn += 1) {
    assert.equal(plannerNoProgressGate(session).decision, 'continue', `turn ${turn + 1} must not settle`);
    if (turn === 7) runTurn(session, readApplicationFile('lib/first.ts'));
    else if (turn === 15) runTurn(session, (s) => { s.writes += 1; s.changedFiles.add('lib/first.ts'); });
    else if (turn === 23) runTurn(session, readApplicationFile('lib/second.ts'));
    else if (turn === 31) runTurn(session, (s) => { s.goalPartsAddressed.add(0); });
    else runTurn(session, () => {});
  }
  // The loop above never settled because every gate check saw a
  // streak below the bound; the final streak (turns 33-40, after the
  // turn-32 reset) reaches the bound only as the 40-turn budget ends.
  assert.equal(session.noProgressTurns, MAX_CONSECUTIVE_NO_PROGRESS_TURNS);
});

test('infrastructure deferrals neither extend nor reset the streak', () => {
  const session = freshSession();
  for (let i = 0; i < 5; i += 1) runTurn(session, () => {});
  assert.equal(session.noProgressTurns, 5);
  // A provider-unavailable turn and a turn-budget deferral: the
  // planner never acted, so the streak is left exactly as it was.
  runTurn(session, () => {}, {deferred: true});
  runTurn(session, () => {}, {deferred: true});
  assert.equal(session.noProgressTurns, 5);
  assert.equal(plannerNoProgressGate(session).decision, 'continue');
  for (let i = 0; i < 3; i += 1) runTurn(session, () => {});
  assert.equal(plannerNoProgressGate(session).decision, 'settle');
});

test('progress markers count only durable evidence growth', () => {
  const session = freshSession();
  const base = markers(session);
  assert.deepEqual(base, {writes: 0, changedFiles: 0, verifiedApplicationReads: 0, goalPartsAddressed: 0});
  // Re-reading the SAME application file is not new information.
  runTurn(session, readApplicationFile('lib/same.ts'));
  assert.equal(session.noProgressTurns, 0); // first read: progress
  runTurn(session, readApplicationFile('lib/same.ts'));
  assert.equal(session.noProgressTurns, 1); // identical re-read: no growth
  // A malformed excerpt (no sha) is not verified evidence.
  runTurn(session, (s) => {
    s.verifiedSourceExcerpts = [...s.verifiedSourceExcerpts, {path: 'lib/other.ts', sha: '', excerpt: 'x'}];
  });
  assert.equal(session.noProgressTurns, 2);
  // A write is progress even with no new reads.
  runTurn(session, (s) => { s.writes += 1; s.changedFiles.add('lib/same.ts'); });
  assert.equal(session.noProgressTurns, 0);
});

test('the gate boundary is exact and malformed streaks fail safe', () => {
  assert.equal(plannerNoProgressGate({noProgressTurns: MAX_CONSECUTIVE_NO_PROGRESS_TURNS - 1}).decision, 'continue');
  assert.equal(plannerNoProgressGate({noProgressTurns: MAX_CONSECUTIVE_NO_PROGRESS_TURNS}).decision, 'settle');
  assert.equal(plannerNoProgressGate({noProgressTurns: undefined}).decision, 'continue');
  assert.equal(plannerNoProgressGate({noProgressTurns: 'eight'}).decision, 'continue');
  assert.equal(nextNoProgressStreak(undefined, {}), 1);
  assert.equal(nextNoProgressStreak(4, {madeProgress: true}), 0);
  assert.equal(nextNoProgressStreak(4, {deferred: true}), 4);
});
