/**
 * Execution-specific guidance derived from persisted, authenticated source
 * inspection history. This is an action-selection preference, not repository
 * permission. The source read, hash-checked GitHub write, and protected CI
 * remain separately enforced by the engineering controller.
 */
import {isApplicationSourceCorrection, isRegressionTestPath} from './paris-repair-deliverables.mjs';

export function hasApplicationSourceCorrection(changedFiles = []) {
  return [...changedFiles].some(path => isApplicationSourceCorrection(path));
}

// Older checkpoints counted edited tests as new. Revalidate against the immutable base.
export async function restoreNewRegressionTests(changedFiles, candidates, absentAtBase) {
  const restored = new Set();
  for (const path of new Set(candidates)) {
    if (typeof path === 'string' && changedFiles.has(path) && isRegressionTestPath(path) && await absentAtBase(path))
      restored.add(path);
  }
  return restored;
}

export function nextRepairActionConstraint(verifiedSourceRead = false, writes = 0, changedFiles = [], newRegressionTests = new Set(), verifiedSourceExcerpts = []) {
  // Inspection keys precede GitHub responses, so rejected reads are not evidence.
  // Legacy successful-read checkpoints still count as one verified read.
  const readCount = verifiedSourceRead === true
    ? (() => {
      const validPaths = new Set(verifiedSourceExcerpts.filter(entry => typeof entry?.path === 'string' && entry.path.length > 0 && /^[a-f0-9]{40}$/.test(entry.sha ?? '') && typeof entry.excerpt === 'string' && entry.excerpt.length > 0).map(entry => entry.path));
      // Assertion/fixture reads are useful context, not application source.
      // Only use the legacy fallback if no valid structured evidence exists.
      return validPaths.size === 0 ? 1 : [...validPaths].filter(isApplicationSourceCorrection).length;
    })()
    : 0;
  if (writes > 0 && !hasApplicationSourceCorrection(changedFiles))
    return 'Only non-application changes have been committed. NEXT action must correct a relevant application source file, or complete with an explicit limitation. A test-only commit cannot be validated or marked as a repair.';
  if (hasApplicationSourceCorrection(changedFiles)) {
    // Only verified newly created tests qualify, not edits to existing assertions.
    if ([...changedFiles].some(path => newRegressionTests.has(path) && isRegressionTestPath(path)))
      return 'A source correction and regression test were committed. NEXT JSON action should be complete with verified commit evidence for independent validation; do not claim tests passed or deployment succeeded.';
    return 'A source correction was committed. Create a new independent regression test in tests/ and complete only with verified commit evidence.';
  }
  if (readCount >= 2)
    return 'You have already read source files. Now propose a narrow exact replace using source text already inspected, or read only one missing specifically relevant file. Do not revisit a broad search/list or unrelated tests. If no justified patch exists, complete with the limitation; never invent a fix.';
  if (readCount === 1)
    return 'You have a verified source read. If it proves the defect, your NEXT JSON action should be replace (with exact old/replacement text) or create (a new implementation), not another broad search. If essential evidence is missing, read one exact relevant path.';
  return 'Discover the most relevant application source file (not a generic test), then read it. Replace only after verifying the actual source content.';
}

/** Readback proves a GitHub write actually returned the committed bytes. */
export function assertCommittedWriteReadback({expectedContent,observedContent,commitSha,branchSha,expectedBlobSha,observedBlobSha}) {
  if(!/^[a-f0-9]{40}$/.test(String(commitSha??'')) ||
     branchSha !== commitSha ||
     !/^[a-f0-9]{40}$/.test(String(expectedBlobSha??'')) ||
     observedBlobSha !== expectedBlobSha ||
     observedContent !== expectedContent)
    throw Error('PARIS_SOURCE_WRITE_READBACK_MISMATCH');
  return {commitSha,contentSha:observedBlobSha,verified:true};
}

/**
 * Deterministic write-progress gate (PARIS end-to-end, 2026-12-11).
 *
 * The Dec 9-10 planner failures were not inference failures: repair
 * 1e2ff83c burned 38 of 40 turns with writes=0, reading file after file
 * (the repeated-inspection recovery kept feeding it fresh files), and
 * two Dec 10 repairs settled as "finished without a verifiable change"
 * the same way. The nextActionConstraint text already told the planner
 * to stop inspecting after 2 verified reads, but it is advisory — the
 * reachable action set never changed, so a non-adapting planner could
 * inspect until MAX_TURNS.
 *
 * This gate changes the reachable set deterministically: once the
 * planner holds MAX_VERIFIED_READS_BEFORE_WRITE distinct verified
 * application-source reads and still has zero writes, inspection
 * actions (search/list/read/workflow_log) are no longer executed. The
 * planner gets a bounded number of forced turns to propose a
 * replace/create (or complete with an explicit limitation); if it
 * spends them still inspecting, the repair settles blocked with
 * PARIS_PLANNER_NO_WRITE_PROGRESS instead of burning the remaining
 * turns. Writes reset the gate entirely — a repair that is making
 * progress is never gated. This grants no write authority: the normal
 * read allowlist, exact-edit admission, commit readback and protected
 * CI still govern every write.
 */
export const MAX_VERIFIED_READS_BEFORE_WRITE = 6;
export const MAX_FORCED_WRITE_TURNS = 3;
export const PARIS_PLANNER_NO_WRITE_PROGRESS = 'PARIS_PLANNER_NO_WRITE_PROGRESS';

/** Distinct verified application-source files the planner has read. */
function applicationReadPaths(previous, verifiedSourceExcerpts) {
  // Only persist distinct paths for budgeting. The two excerpts remain the
  // sole durable source text and these paths never authorize an edit.
  const paths = new Set(Array.isArray(previous)
    ? previous.filter(path => path && isApplicationSourceCorrection(path)) : []);
  for (const entry of Array.isArray(verifiedSourceExcerpts) ? verifiedSourceExcerpts : []) {
    if (typeof entry?.path === 'string' && entry.path.length > 0 &&
        /^[a-f0-9]{40}$/.test(entry.sha ?? '') &&
        typeof entry.excerpt === 'string' && entry.excerpt.length > 0 &&
        isApplicationSourceCorrection(entry.path))
      paths.add(entry.path);
  }
  return paths;
}

export function rememberApplicationReads(previous = [], verifiedSourceExcerpts = []) {
  return [...applicationReadPaths(previous, verifiedSourceExcerpts)].slice(0, MAX_VERIFIED_READS_BEFORE_WRITE);
}

export function verifiedApplicationReadCount(verifiedSourceExcerpts = [], verifiedReadPaths = []) {
  return applicationReadPaths(verifiedReadPaths, verifiedSourceExcerpts).size;
}

/** Append a successful read to the persisted distinct-read ledger. */
export function recordVerifiedReadPath(verifiedReadPaths = [], path) {
  const paths = [...new Set((Array.isArray(verifiedReadPaths) ? verifiedReadPaths : [])
    .filter(entry => typeof entry === 'string' && entry.length > 0))];
  if (typeof path === 'string' && path.length > 0 && !paths.includes(path))
    paths.push(path);
  // Bounded: the gate only needs to know the cap was crossed, and the
  // checkpoint must not grow with every inspection turn.
  return paths.slice(-64);
}

/**
 * Write-only mode: inspection is closed for this repair. The planner
 * prompt must say so in the system policy and the action constraint —
 * Dec 15 row 77367650 spent all three forced turns proposing further
 * reads because the INSPECTION CLOSED observation was starved out of
 * the budgeted prompt by source excerpts while the constraint text
 * still offered "read only one missing file".
 */
export function plannerWriteOnlyMode({writes = 0, verifiedSourceExcerpts = [], verifiedReadPaths = [], forcedWriteTurns = 0} = {}) {
  if (writes > 0) return false;
  const forced = Number.isSafeInteger(forcedWriteTurns) && forcedWriteTurns > 0 ? forcedWriteTurns : 0;
  return forced > 0 ||
    verifiedApplicationReadCount(verifiedSourceExcerpts, verifiedReadPaths) >= MAX_VERIFIED_READS_BEFORE_WRITE;
}

export function writeOnlyActionConstraint(verifiedReads = 0) {
  return `WRITE-ONLY: inspection is closed. You have verified ${verifiedReads} source files and committed zero writes. ` +
    'Your NEXT JSON action MUST be replace, create, or complete — search, list, read and workflow_log actions will not execute and will settle this repair as blocked. ' +
    'For replace, copy a SHORT exact contiguous block from the verified source already shown as "old" and give the corrected "replacement"; keep both small. ' +
    'If no justified edit exists in the source already inspected, complete with the explicit limitation instead of inspecting further. Do not invent a fix.';
}

export function failedLearnerPreflight(steps, log) {
  return Array.isArray(steps) && steps.some(step =>
    step?.conclusion === 'failure' &&
    step.name === 'Attest the synthetic account and cleanup access before writes') &&
    /^(?:\d{4}-\d{2}-\d{2}T\S+ +)?PARIS_QA_LEARNER_ATTESTATION_FAILED\r?$/m.test(log);
}

/**
 * Decide whether an inspection action may execute.
 * Returns {decision: 'inspect'|'force-write'|'settle', verifiedReads}.
 * - inspect: normal execution.
 * - force-write: do not execute the inspection; the caller records a
 *   forced turn and directs the planner to write or complete.
 * - settle: forced turns exhausted with zero writes; settle blocked.
 */
export function plannerProgressGate({writes = 0, verifiedSourceExcerpts = [], verifiedReadPaths = [], forcedWriteTurns = 0, actionType = ''} = {}) {
  const verifiedReads = rememberApplicationReads(verifiedReadPaths, verifiedSourceExcerpts).length;
  if (writes > 0 || !['search', 'list', 'read', 'workflow_log'].includes(actionType))
    return {decision: 'inspect', verifiedReads};
  if (verifiedReads < MAX_VERIFIED_READS_BEFORE_WRITE)
    return {decision: 'inspect', verifiedReads};
  const forced = Number.isSafeInteger(forcedWriteTurns) && forcedWriteTurns > 0 ? forcedWriteTurns : 0;
  if (forced >= MAX_FORCED_WRITE_TURNS)
    return {decision: 'settle', verifiedReads};
  return {decision: 'force-write', verifiedReads};
}

/**
 * Deterministic deliverable gate (patch-gate starvation cure, 2026-12-27).
 *
 * The write-progress gate above governs only the ZERO-WRITE phase: it
 * disengages the moment writes > 0. The deliverables gate at the end of
 * the planner session, however, demands TWO deliverables — an application
 * source correction AND a newly created regression test. Production
 * checkpoints from Dec 27-28, 2026 (repairs aafb28ee, 339c80dc, 7f81b783,
 * ac4ea5e7 and siblings, nine rows in all) show the resulting economics
 * exactly: 38 inspection turns, 1 write (the correction, committed early),
 * 0 tests, turn budget exhausted at 40 — the planner kept reading new
 * files (the repeated-inspection recovery kept redirecting it to fresh
 * "goal-relevant" source) and the advisory constraint text ("create a new
 * regression test next") never changed the reachable action set, the
 * same failure the Dec 11 gate was built to kill for the first write.
 * Every one of those repairs then settled blocked at the deliverables
 * gate with its correction stranded on its checkpoint branch.
 *
 * This gate is the second write-progress gate, for the second
 * deliverable: once an application source correction is committed and
 * the regression test is still missing, inspection actions stop
 * executing. The planner gets a bounded number of forced turns to create
 * the test (or refine the correction, or complete); spending them still
 * inspecting settles the repair with PARIS_PLANNER_DELIVERABLE_INCOMPLETE
 * instead of burning the remaining turns. The deliverables gate itself
 * is untouched: a candidate without both deliverables still cannot
 * stage. This grants no write authority — the create path's own guards
 * (no test-only repairs, no overwriting existing files, commit readback)
 * still govern the test creation.
 */
export const MAX_FORCED_DELIVERABLE_TURNS = 3;
export const PARIS_PLANNER_DELIVERABLE_INCOMPLETE = 'PARIS_PLANNER_DELIVERABLE_INCOMPLETE';

/** Which deliverable is missing, if exactly one is: 'correction' while no
 * application source correction is committed (the write-progress gate's
 * phase), 'regression-test' once the correction exists but no newly
 * created regression test does, null when both deliverables are present. */
export function missingDeliverable(changedFiles = [], newRegressionTests = new Set()) {
  if (!hasApplicationSourceCorrection(changedFiles)) return 'correction';
  if (![...changedFiles].some(path => newRegressionTests.has(path) && isRegressionTestPath(path)))
    return 'regression-test';
  return null;
}

/**
 * Decide whether an action may execute while the regression test is the
 * only missing deliverable. Mirrors plannerProgressGate:
 * - inspect: the gate is inactive (no correction yet, or both
 *   deliverables present) or the action is a write/complete.
 * - force-deliverable: do not execute the inspection; the caller records
 *   a forced turn and directs the planner to the missing test.
 * - settle: forced turns exhausted with the test still missing; settle
 *   blocked with PARIS_PLANNER_DELIVERABLE_INCOMPLETE.
 */
export function plannerDeliverableGate({changedFiles = [], newRegressionTests = new Set(), forcedDeliverableTurns = 0, actionType = ''} = {}) {
  const missing = missingDeliverable(changedFiles, newRegressionTests);
  if (missing !== 'regression-test')
    return {decision: 'inspect', missing};
  if (!['search', 'list', 'read', 'workflow_log'].includes(actionType))
    return {decision: 'inspect', missing};
  const forced = Number.isSafeInteger(forcedDeliverableTurns) && forcedDeliverableTurns > 0 ? forcedDeliverableTurns : 0;
  if (forced >= MAX_FORCED_DELIVERABLE_TURNS)
    return {decision: 'settle', missing};
  return {decision: 'force-deliverable', missing};
}

/**
 * Deliverable mode: the prompt must present the deliverable-only action
 * set (and the deliverable policy) whenever the gate has begun forcing
 * turns, and throughout a deliverable-completion extension — the same
 * lesson as write-only mode (Dec 15 row 77367650): a constraint that
 * still offers inspection while the controller refuses to execute it
 * spends the forced turns on proposals that cannot run.
 */
export function plannerDeliverableMode({changedFiles = [], newRegressionTests = new Set(), forcedDeliverableTurns = 0, extensionActive = false} = {}) {
  if (missingDeliverable(changedFiles, newRegressionTests) !== 'regression-test') return false;
  const forced = Number.isSafeInteger(forcedDeliverableTurns) && forcedDeliverableTurns > 0 ? forcedDeliverableTurns : 0;
  return forced > 0 || extensionActive === true;
}

/**
 * General no-progress cutoff (queue-completion Item 5, 2026-12-28).
 *
 * The two gates above are state-specific: the write-progress gate counts
 * only distinct verified APPLICATION-source reads at zero writes, and
 * the deliverable gate engages only after a correction is committed.
 * Every other non-progress turn shape was counted by NOTHING: a search
 * that finds nothing new, a read of a non-application file, a rejected
 * (guessed/protected) read, a blocked replace whose anchor text varies
 * slightly each turn (a fresh edit-budget key every time, so the barred
 * /strategy breakers never trip), a blocked create, a rejected complete.
 * Each such turn is individually "handled" with feedback and the loop
 * runs on to MAX_TURNS (40, +6 deliverable extension), where the session
 * settles with the generic prose strings ("Internal engineering finished
 * without a verifiable repository change." / "Repair requires an
 * application correction and a regression test…") — the ledger then
 * records only PARIS_PATCH_FAILED with a prose detail, and the 40 burned
 * turns are invisible except as checkpoint.nextTurn. That is the
 * REPAIR_ATTEMPT_BUDGET_EXCEEDED pattern: budget consumed, no named
 * mechanism, no early escalation.
 *
 * This tracker is the common bound the specific gates lack. A turn
 * makes PROGRESS only when the repair's durable evidence grows:
 * - a write commits (writes count or changed-file set grows), or
 * - a NEW verified application-source read lands (the same evidence
 *   the write-progress gate counts — a planner that is still learning
 *   the file it must edit is progressing), or
 * - a goal part becomes addressed by a write.
 * Anything else — inspections of already-known or non-application
 * material, rejected/blocked/barred actions, parse rejections, forced
 * gate deflections, completion rejections — is a no-progress turn.
 * MAX_CONSECUTIVE_NO_PROGRESS_TURNS consecutive no-progress turns settle
 * the repair with the distinct PARIS_PLANNER_NO_PROGRESS code, with the
 * checkpoint preserved, instead of burning the remaining budget. The
 * bound is deliberately looser than the specific gates' forced-turn
 * allowances (3): heterogeneous exploration has more legitimate variety
 * than the single-state loops those gates govern, while the observed
 * production burns ran to dozens of consecutive no-progress turns.
 * Infrastructure deferrals (an inference turn that never ran because
 * the provider was unavailable or the turn could not fit its budget)
 * are NOT planner no-progress: the caller marks them deferred and the
 * streak is left unchanged. This grants no write authority and relaxes
 * no existing gate — the specific gates still settle earlier whenever
 * their state applies.
 */
export const MAX_CONSECUTIVE_NO_PROGRESS_TURNS = 8;
export const PARIS_PLANNER_NO_PROGRESS = 'PARIS_PLANNER_NO_PROGRESS';

/** The durable progress markers of a planner session, as a comparable
 * snapshot. Only growth counts: markers are monotonic within a session
 * (writes and addressed goal parts never decrease; the verified-read
 * ledger is append-only within its bound).
 * @param {{writes?: number, changedFiles?: string[] | Set<string>, verifiedSourceExcerpts?: unknown[], verifiedReadPaths?: string[], goalPartsAddressed?: number[] | Set<number>}} [state]
 */
export function plannerProgressMarkers({writes = 0, changedFiles = [], verifiedSourceExcerpts = [], verifiedReadPaths = [], goalPartsAddressed = []} = {}) {
  return {
    writes: Number.isSafeInteger(writes) && writes > 0 ? writes : 0,
    changedFiles: changedFiles instanceof Set ? changedFiles.size : (Array.isArray(changedFiles) ? changedFiles.length : 0),
    verifiedApplicationReads: verifiedApplicationReadCount(verifiedSourceExcerpts, verifiedReadPaths),
    goalPartsAddressed: goalPartsAddressed instanceof Set ? goalPartsAddressed.size : (Array.isArray(goalPartsAddressed) ? goalPartsAddressed.length : 0),
  };
}

/** True when any progress marker grew between two snapshots. */
export function turnMadeProgress(before, after) {
  if (!before || !after) return false;
  return after.writes > before.writes ||
    after.changedFiles > before.changedFiles ||
    after.verifiedApplicationReads > before.verifiedApplicationReads ||
    after.goalPartsAddressed > before.goalPartsAddressed;
}

/** The consecutive no-progress streak after one executed turn.
 * A progress turn resets it; an infrastructure-deferred turn (no
 * planner action was ever taken) leaves it unchanged; any other turn
 * extends it. Malformed prior state fails closed to a full streak
 * only when it is not a usable count — a missing value is a fresh
 * session (0), a corrupt one is treated as 0 rather than inventing
 * progress or a settle. */
export function nextNoProgressStreak(previous, {madeProgress = false, deferred = false} = {}) {
  const prior = Number.isSafeInteger(previous) && previous > 0 ? previous : 0;
  if (madeProgress) return 0;
  if (deferred) return prior;
  return prior + 1;
}

/** Decide, BEFORE a turn's inference is spent, whether the recorded
 * streak has already reached the cutoff: settle with
 * PARIS_PLANNER_NO_PROGRESS instead of burning another turn. */
export function plannerNoProgressGate({noProgressTurns = 0} = {}) {
  const streak = Number.isSafeInteger(noProgressTurns) && noProgressTurns > 0 ? noProgressTurns : 0;
  return streak >= MAX_CONSECUTIVE_NO_PROGRESS_TURNS
    ? {decision: 'settle', noProgressTurns: streak}
    : {decision: 'continue', noProgressTurns: streak};
}

/** Record-integrity bound on the no-progress settle (owner ruling,
 * Dec 29, 2026 — "it can never lie like this again"): a session whose
 * checkpoint already holds BOTH deliverables (a committed correction
 * and its regression test) has, by the record's own evidence, made
 * the progress the PARIS_PLANNER_NO_PROGRESS label denies. Writing
 * that settle against such a checkpoint misrecords the session — 18
 * corrective-pass arcs were stamped NO_PROGRESS over complete staged
 * candidates. So when the streak reaches the cutoff over a complete
 * checkpoint, the settle is REFUSED once: the planner is directed to
 * answer with the staged candidate (complete, or a further write),
 * and that answer counts as progress. The refusal is spent once per
 * session (answerOffered persists in the checkpoint); a planner that
 * still will not answer after the refusal settles under the ordinary
 * gate, with the refusal on its record. A checkpoint missing a
 * deliverable settles immediately — the refusal protects staged
 * work, never unfinished work. */
export function plannerSettleRefusal({noProgressTurns = 0, deliverablesComplete = false, answerOffered = false} = {}) {
  const gate = plannerNoProgressGate({noProgressTurns});
  if (gate.decision !== 'settle') return {decision: 'continue', noProgressTurns: gate.noProgressTurns};
  if (deliverablesComplete === true && answerOffered !== true)
    return {decision: 'offer-answer', noProgressTurns: gate.noProgressTurns};
  return {decision: 'settle', noProgressTurns: gate.noProgressTurns};
}

export function deliverableActionConstraint(changedFiles = []) {
  const corrections = [...changedFiles].filter(isApplicationSourceCorrection);
  return 'DELIVERABLE MODE: a source correction is committed (' + corrections.join(', ') + ') and the repair still owes its regression test. ' +
    'Inspection is CLOSED — search, list, read and workflow_log actions will not execute and will settle this repair as blocked. ' +
    'Your NEXT JSON action MUST be create for a NEW regression test under tests/ (a .test.ts, .test.tsx or .test.mjs file that did not exist at the base) exercising the corrected behavior, ' +
    'a replace refining the committed correction, or complete. Write the test from the verified source already shown; do not claim the test passed — independent validation runs it.';
}
