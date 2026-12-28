import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  plannerProgressGate,
  plannerWriteOnlyMode,
  recordVerifiedReadPath,
  verifiedApplicationReadCount,
  writeOnlyActionConstraint,
  MAX_VERIFIED_READS_BEFORE_WRITE,
} from '../../lib/devstudio/paris-action-loop.mjs';
import {rememberVerifiedRepairSource, repairPlannerObservations}
  from '../../lib/devstudio/paris-source-evidence.mjs';
import {budgetRepairMessages} from '../../lib/devstudio/repair-inference-budget.mjs';
import {PARIS_REPAIR_WRITE_ONLY_POLICY}
  from '../../lib/devstudio/paris-repair-action-policy.mjs';

// Dec 13-15 zero-write root causes, proven from the ledger:
// (1) durable excerpts cap at two files, so a gate counting excerpts
//     could never reach six verified reads — Dec 13-14 repairs read
//     9-38 files with forcedWriteTurns stuck at 0;
// (2) when the gate did close inspection (Dec 15 row 77367650), the
//     INSPECTION CLOSED directive was starved out of the budgeted
//     prompt by the source excerpts appended behind it, while the
//     action constraint still offered another read — the planner
//     spent all three forced turns proposing reads it never saw
//     refused, and settled PARIS_PLANNER_NO_WRITE_PROGRESS, writes=0.
const sha = 'a'.repeat(40);

test('gate trips on distinct successful reads even though excerpts cap at two', () => {
  let excerpts = [];
  let paths = [];
  for (let i = 0; i < MAX_VERIFIED_READS_BEFORE_WRITE; i += 1) {
    const path = `lib/source-${i}.ts`;
    excerpts = rememberVerifiedRepairSource(excerpts, {path, sha, excerpt: 'verified source'});
    paths = recordVerifiedReadPath(paths, path);
  }
  assert.equal(excerpts.length, 2, 'durable excerpt evidence stays capped');
  assert.equal(verifiedApplicationReadCount(excerpts), 2, 'excerpt-only count cannot trip the gate');
  assert.equal(verifiedApplicationReadCount(excerpts, paths), MAX_VERIFIED_READS_BEFORE_WRITE);
  const gate = plannerProgressGate({
    writes: 0, verifiedSourceExcerpts: excerpts, verifiedReadPaths: paths,
    forcedWriteTurns: 0, actionType: 'read',
  });
  assert.equal(gate.decision, 'force-write');
  assert.equal(plannerWriteOnlyMode({
    writes: 0, verifiedSourceExcerpts: excerpts, verifiedReadPaths: paths, forcedWriteTurns: 0,
  }), true);
});

test('read ledger dedupes, bounds, and ignores non-application paths in the count', () => {
  let paths = [];
  for (let i = 0; i < 80; i += 1) paths = recordVerifiedReadPath(paths, `lib/f-${i}.ts`);
  paths = recordVerifiedReadPath(paths, 'lib/f-79.ts');
  assert.equal(paths.length, 64);
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(verifiedApplicationReadCount([], ['tests/unit/a.test.ts', 'lib/a.ts', 'lib/a.ts', 42, null]), 1);
  assert.deepEqual(recordVerifiedReadPath(undefined, ''), []);
});

test('write-only mode ends once a write lands', () => {
  const paths = Array.from({length: MAX_VERIFIED_READS_BEFORE_WRITE}, (_, i) => `lib/s-${i}.ts`);
  assert.equal(plannerWriteOnlyMode({writes: 1, verifiedReadPaths: paths, forcedWriteTurns: 2}), false);
  assert.equal(plannerWriteOnlyMode({writes: 0, verifiedReadPaths: [], forcedWriteTurns: 1}), true);
  assert.equal(plannerWriteOnlyMode({writes: 0, verifiedReadPaths: paths.slice(0, 3), forcedWriteTurns: 0}), false);
});

test('INSPECTION CLOSED directive is admitted first and survives prompt budgeting', () => {
  const excerpts = [
    {path: 'components/paris/ParisChat.tsx', sha, excerpt: 'const x = 1;\n'.repeat(300)},
    {path: 'apps/admin/app/live-chat/page.tsx', sha: 'b'.repeat(40), excerpt: 'export default function Page() {}\n'.repeat(60)},
  ];
  const directive = 'INSPECTION CLOSED: you have verified 6 source files and committed zero writes. ' +
    'Inspection actions will no longer execute. NEXT action must be replace or create using source ' +
    'text already inspected, or complete with an explicit limitation. Do not invent a fix.';
  const observations = [
    'INSPECTION REDIRECTED to authenticated goal-relevant source: apps/admin/app/live-chat/page.tsx',
    'READ apps/admin/app/live-chat/page.tsx (sha ' + 'b'.repeat(40) + '):\n' + 'export default function Page() {}\n'.repeat(20),
    directive,
  ];
  const plannerObs = repairPlannerObservations(observations, excerpts);
  assert.equal(plannerObs.at(-1), directive, 'directive last = admitted first by the budgeter');
  const messages = [
    {role: 'system', content: 'I'.repeat(900) + PARIS_REPAIR_WRITE_ONLY_POLICY},
    {role: 'user', content: JSON.stringify({
      task: 'Diagnose and correct failed production release. '.repeat(28),
      turn: 11, writes: 0, maximumWrites: 100, observations: plannerObs,
      discoveredFiles: [], changedFiles: [], inspectionAlreadyPerformed: [],
      blockedEditsAlreadyAttempted: [], refusedEditsAlreadyAttempted: [],
      nextActionConstraint: writeOnlyActionConstraint(6),
    })},
  ];
  const budgeted = budgetRepairMessages(messages, 8192, 1536, 'cpu', 45_000);
  assert.ok(budgeted[1].content.includes('INSPECTION CLOSED'),
    'the forced-write directive must reach the model');
  assert.ok(budgeted[1].content.includes('WRITE-ONLY'));
});

test('write-only prompt offers no inspection action', () => {
  assert.ok(!PARIS_REPAIR_WRITE_ONLY_POLICY.includes('"type":"read"'));
  assert.ok(!PARIS_REPAIR_WRITE_ONLY_POLICY.includes('"type":"search"'));
  assert.ok(!PARIS_REPAIR_WRITE_ONLY_POLICY.includes('"type":"list"'));
  assert.ok(!PARIS_REPAIR_WRITE_ONLY_POLICY.includes('"type":"workflow_log"'));
  assert.ok(PARIS_REPAIR_WRITE_ONLY_POLICY.includes('"type":"replace"'));
  const constraint = writeOnlyActionConstraint(6);
  assert.match(constraint, /MUST be replace, create, or complete/);
  assert.ok(!/read only one/.test(constraint), 'no contradictory read offer');
});

test('engine persists the read ledger and selects the write-only prompt', () => {
  const source = readFileSync(new URL('../../lib/devstudio/paris-code-engineer.ts', import.meta.url), 'utf8');
  assert.match(source, /verifiedReadPaths = recordVerifiedReadPath\(verifiedReadPaths, file\.path\)/);
  assert.match(source, /verifiedReadPaths,newRegressionTests:.*verifiedSourceExcerpts,inferenceStrikes,forcedWriteTurns,forcedDeliverableTurns,deliverableExtensionTurns,deliverableCorrectionUsed\}\);/);
  assert.match(source, /plannerProgressGate\(\{writes, verifiedReadPaths, verifiedSourceExcerpts, forcedWriteTurns, actionType: action\.type\}\)/);
  assert.match(source, /writeOnly \? PARIS_REPAIR_WRITE_ONLY_POLICY : deliverableMode \? PARIS_REPAIR_DELIVERABLE_POLICY : PARIS_REPAIR_ACTION_POLICY/);
  assert.match(source, /discoveredFiles: \(writeOnly \|\| deliverableMode\) \? \[\] : discoveredFiles/);
});
