import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PARIS_CREW_BLOCKING_UNSPECIFIED,
  PARIS_CREW_DISSENT_MAX_ROUNDS_PER_HEAD,
  PARIS_CREW_DISSENT_MAX_TOTAL_ROUNDS,
  PARIS_CREW_DISSENT_UNRESOLVED,
  PARIS_CREW_UNNAMED_REASK_MAX,
  advanceCrewDissentState,
  crewBlockerText,
  crewCorrectiveInstruction,
  crewDissentDecision,
  emptyCrewDissentState,
  reconstructPlannerCheckpoint,
} from './crew-dissent.mjs';

const HEAD_A = 'a'.repeat(40);
const HEAD_B = 'b'.repeat(40);

const piece = (lane, over = {}) => ({
  lane, taskId: `${lane}-task`, status: 'completed', verdict: 'CLEAR', verdictLine: null,
  signed: true, dissented: false, unsignedBlocking: false, blocker: null, ...over,
});
const dissenting = (lane, blocker) => piece(lane, {
  verdict: 'BLOCKING', verdictLine: `${lane === 'ZORA' ? 'RULES' : lane === 'ELLIE' ? 'ACCEPTANCE' : 'LANDING'} BLOCKING`,
  signed: false, dissented: true, blocker,
});
const unsignedBlocking = (lane) => piece(lane, {
  verdict: 'BLOCKING', verdictLine: 'ACCEPTANCE BLOCKING', signed: false, dissented: false, unsignedBlocking: true, blocker: null,
});

/** Simulate the drive: ask the decision, record the performed action,
 * repeat — the exact loop repair-phase-worker.ts runs. */
function simulate({ pieces, candidateSha, plannerChangesHead = false, maxIterations = 40 }) {
  let state = emptyCrewDissentState();
  let head = candidateSha;
  let plannerPasses = 0;
  const actions = [];
  for (let i = 0; i < maxIterations; i++) {
    const decision = crewDissentDecision({ pieces, state, candidateSha: head });
    actions.push(decision.action);
    if (decision.action === 'reengage-planner') {
      plannerPasses += 1;
      state = advanceCrewDissentState(state, { type: 'planner-reengaged', head, dissents: decision.dissents }, '2026-12-29T00:00:00.000Z');
      if (plannerChangesHead) head = head === HEAD_A ? HEAD_B : HEAD_A;
      continue;
    }
    if (decision.action === 'reask-unnamed') {
      for (const lane of decision.lanes) {
        state = advanceCrewDissentState(state, { type: 'reask-unnamed', lane: lane.lane, head }, '2026-12-29T00:00:00.000Z');
      }
      continue;
    }
    return { final: decision, plannerPasses, actions, state };
  }
  return { final: { action: 'never-settled' }, plannerPasses, actions, state };
}

test('REPRODUCTION — the pre-fix rule (reopen the dissenting lane only, no cap) never settles', () => {
  // The old drive, modeled exactly: on dissent, reopen the lane with its
  // own prior verdict as the only new input; candidate unchanged; no
  // round counter anywhere. Production evidence: repair 37102c30
  // reached reopen round 10+ and another repair reached round 14, with
  // zero reopened tasks ever returning CLEAR.
  let rounds = 0;
  let settled = false;
  for (let i = 0; i < 20; i++) {
    const dissented = true; // the lane re-reads its own verdict; nothing new to judge
    if (!dissented) { settled = true; break; }
    rounds += 1; // enqueueParisCrewReopen: previous reopen terminal -> round+1
  }
  assert.equal(settled, false);
  assert.equal(rounds, 20);
});

test('a BLOCKING verdict in the bare production form names no blocker and is not a dissent', () => {
  // The exact shape production recorded for ELLIE and LIZZY on
  // 37102c30's Checkpoint 1 (crew-review.ts first-line-only payload).
  const bare = { result_json: { verdict: 'ACCEPTANCE BLOCKING', readyToMerge: false, testsVerified: false, deploymentVerified: false }, tool_output: '' };
  assert.equal(crewBlockerText(bare), null);
  const bareLanding = { result_json: { verdict: 'LANDING BLOCKING', readyToMerge: false, testsVerified: false, deploymentVerified: false }, tool_output: '' };
  assert.equal(crewBlockerText(bareLanding), null);
});

test('a BLOCKING verdict with the blocker in its report text carries the blocker', () => {
  const withReport = {
    result_json: {
      verdict: 'ACCEPTANCE BLOCKING',
      message: 'ACCEPTANCE BLOCKING\nThe candidate changes no serving code: the narration fix sits on a branch no deployment reads, so learners still hear the duplicated narration.',
    },
    tool_output: '',
  };
  const blocker = crewBlockerText(withReport);
  assert.ok(blocker && blocker.includes('candidate changes no serving code'));
  const explicit = { result_json: { verdict: 'LANDING BLOCKING', blocker: 'No deployment evidence ties this head to a serving build.' }, tool_output: '' };
  assert.equal(crewBlockerText(explicit), 'No deployment evidence ties this head to a serving build.');
  const clear = { result_json: { verdict: 'RULES CLEAR', message: 'RULES CLEAR\nAll safeguards hold.' }, tool_output: '' };
  assert.equal(crewBlockerText(clear), null);
});

test('signed dissent on an unchanged candidate re-engages the planner, then settles at the per-head bound', () => {
  const pieces = [piece('ZORA'), dissenting('ELLIE', 'Acceptance walk cannot pass: the finished page is never assembled for the learner.'), dissenting('LIZZY', 'No live acceptance check exists for this head.')];
  const run = simulate({ pieces, candidateSha: HEAD_A });
  assert.equal(run.final.action, 'settle-unresolved');
  assert.equal(run.final.code, PARIS_CREW_DISSENT_UNRESOLVED);
  assert.equal(run.plannerPasses, PARIS_CREW_DISSENT_MAX_ROUNDS_PER_HEAD);
  // Once settled, the decision stays settled — no further round can open.
  const again = crewDissentDecision({ pieces, state: run.state, candidateSha: HEAD_A });
  assert.equal(again.action, 'settle-unresolved');
});

test('a changed candidate earns fresh per-head rounds, but the total bound still ends the line', () => {
  const pieces = [piece('ZORA'), dissenting('ELLIE', 'Still blocked.'), piece('LIZZY')];
  const run = simulate({ pieces, candidateSha: HEAD_A, plannerChangesHead: true });
  assert.equal(run.final.action, 'settle-unresolved');
  assert.equal(run.final.code, PARIS_CREW_DISSENT_UNRESOLVED);
  assert.equal(run.plannerPasses, PARIS_CREW_DISSENT_MAX_TOTAL_ROUNDS);
});

test('an unnamed blocking is re-asked by name, bounded, then settles as unspecified — and never reaches the planner', () => {
  const pieces = [piece('ZORA'), unsignedBlocking('ELLIE'), piece('LIZZY')];
  const run = simulate({ pieces, candidateSha: HEAD_A });
  assert.equal(run.final.action, 'settle-unspecified');
  assert.equal(run.final.code, PARIS_CREW_BLOCKING_UNSPECIFIED);
  assert.equal(run.plannerPasses, 0);
  assert.equal(run.actions.filter((a) => a === 'reask-unnamed').length, PARIS_CREW_UNNAMED_REASK_MAX);
});

test('a piece that ended blocked without a verdict is re-asked by name, bounded, then settles as unspecified', () => {
  // Production shape, Dec 29, 2026 (repair 71196e5a): ELLIE's crew task
  // ended in the terminal 'blocked' state with
  // PARIS_CREW_REVIEW_VERDICT_REQUIRED — no verdict line at all. The
  // pre-fix decision read any non-completed piece as still working and
  // waited forever; the stop is unsigned, so it takes the same
  // reask-then-settle path as an unnamed BLOCKING.
  const blockedSilently = (lane) => piece(lane, {
    status: 'blocked', verdict: 'unparsed', verdictLine: null, signed: false, dissented: false, unsignedBlocking: false, blocker: null,
  });
  const pieces = [piece('ZORA'), blockedSilently('ELLIE'), piece('LIZZY')];
  const run = simulate({ pieces, candidateSha: HEAD_A });
  assert.equal(run.final.action, 'settle-unspecified');
  assert.equal(run.final.code, PARIS_CREW_BLOCKING_UNSPECIFIED);
  assert.equal(run.plannerPasses, 0);
  assert.equal(run.actions.filter((a) => a === 'reask-unnamed').length, PARIS_CREW_UNNAMED_REASK_MAX);
});

test('a piece still working is a wait, and a landed fold is not a dissent decision', () => {
  const pending = [piece('ZORA'), piece('ELLIE', { status: 'pending', signed: false }), dissenting('LIZZY', 'x'.repeat(20))];
  assert.equal(crewDissentDecision({ pieces: pending, state: emptyCrewDissentState(), candidateSha: HEAD_A }).action, 'wait');
  const landed = [piece('ZORA'), piece('ELLIE'), piece('LIZZY')];
  assert.equal(crewDissentDecision({ pieces: landed, state: emptyCrewDissentState(), candidateSha: HEAD_A }).action, 'wait');
});

test('the corrective instruction carries each dissent verbatim and demands a changed candidate', () => {
  const text = crewCorrectiveInstruction([
    { lane: 'ELLIE', verdictLine: 'ACCEPTANCE BLOCKING', blocker: 'The replay pane never assembles.' },
    { lane: 'LIZZY', verdictLine: 'LANDING BLOCKING', blocker: 'No serving build carries this head.' },
  ], HEAD_A);
  assert.ok(text.includes('ELLIE ACCEPTANCE BLOCKING: The replay pane never assembles.'));
  assert.ok(text.includes('LIZZY LANDING BLOCKING: No serving build carries this head.'));
  assert.ok(text.includes(HEAD_A));
  assert.ok(/CHANGE the code/.test(text));
});

test('the planner checkpoint is reconstructed from the completed candidate for a same-branch corrective pass', () => {
  const candidate = {
    branch: { name: 'studio/37102c30-my85b489', sha: HEAD_A },
    base_sha: HEAD_B,
    changed_files: ['lib/ultimate-course-builder/quality/narration-quality.ts', 'tests/narration-quality.test.tsx'],
    commits: ['5b4fde90d127aa78b4f36bf568f495c5854f2efb', HEAD_A],
    summary: 'Repair staged; independent tests are required before publication.',
  };
  const checkpoint = reconstructPlannerCheckpoint(candidate, 'CREW DISSENT — CORRECTIVE PASS', 9000000000290, '2026-12-29T00:00:00.000Z');
  assert.equal(checkpoint.version, 1);
  assert.equal(checkpoint.branch, 'studio/37102c30-my85b489');
  assert.equal(checkpoint.baseSha, HEAD_B);
  assert.equal(checkpoint.headSha, HEAD_A);
  assert.equal(checkpoint.nextTurn, 0);
  assert.equal(checkpoint.complete, false);
  assert.deepEqual(checkpoint.observations, ['CREW DISSENT — CORRECTIVE PASS']);
  assert.deepEqual(checkpoint.newRegressionTests, ['tests/narration-quality.test.tsx']);
  assert.deepEqual(checkpoint.commits, candidate.commits);
  assert.equal(checkpoint.budgetRunId, 9000000000290);
});
