/**
 * Planner-visible action state derived from persisted, authenticated source
 * inspection history. This mirrors the execution gate; it grants no repository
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

export function nextRepairActionConstraint(verifiedSourceRead = false, writes = 0, changedFiles = [], newRegressionTests = new Set(), verifiedSourceExcerpts = [], actionState = repairPlannerActionState({writes, verifiedSourceExcerpts})) {
  // The two retained excerpts cannot represent the full persisted read budget.
  // This constraint is immutable prompt state, unlike rolling observations.
  if (writes === 0 && isRepairInspectionClosed(actionState))
    return 'INSPECTION CLOSED: search, list, read and workflow_log will not execute. NEXT action must be replace or create using verified exact source already supplied, or complete with an explicit limitation. Do not invent a fix or infer edit authority from a previously read path.';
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

export function verifiedApplicationReadCount(verifiedSourceExcerpts = []) {
  return applicationReadPaths([], verifiedSourceExcerpts).size;
}

export function failedLearnerPreflight(steps, log) {
  if (!Array.isArray(steps) || typeof log !== 'string') return false;
  // Require both the trusted failed step and its exact emitted diagnostic.
  // The current fixture prints the code alone; quoted source/commands are not
  // failure evidence. Timestamp and line matching are deliberately bounded.
  return steps.some(step => step?.conclusion === 'failure' && (
    (step.name === 'Attest the synthetic account and cleanup access before writes' &&
      /^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z[ \t]{1,4})?PARIS_QA_LEARNER_ATTESTATION_FAILED\r?$/m.test(log)) ||
    ((step.name === 'Provision and attest a disposable PARIS learner' ||
      step.name === "Remove and verify only this attempt's drafts, chat and disposable learner") &&
      /^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z[ \t]{1,4})?PARIS_QA_PROFILE_MISMATCH\r?$/m.test(log))
  ));
}

export function isRepairInspectionClosed(actionState) {
  return actionState?.decision === 'force-write' || actionState?.decision === 'settle';
}

/**
 * Non-optional planner input, kept beside the task rather than in observations.
 * Derive it every turn from the same checkpoint fields as the execution gate.
 * A closed inspection budget still permits a justified write or a truthful
 * limitation, including after the last forced turn. Only another inspection
 * invokes the gate's settle decision; this state never authorizes an edit.
 */
export function repairPlannerActionState({writes = 0, verifiedSourceExcerpts = [], verifiedReadPaths = [], forcedWriteTurns = 0} = {}) {
  const forced = Number.isSafeInteger(forcedWriteTurns) && forcedWriteTurns > 0 ? forcedWriteTurns : 0;
  const progress = plannerProgressGate({writes, verifiedSourceExcerpts, verifiedReadPaths,
    forcedWriteTurns:forced, actionType:'read'});
  return {
    ...progress,
    forcedWriteTurns:forced,
    remainingForcedWriteTurns:Math.max(0, MAX_FORCED_WRITE_TURNS - forced),
    allowedActions:isRepairInspectionClosed(progress)
      ? ['replace', 'create', 'complete']
      : ['search', 'list', 'read', 'workflow_log', 'replace', 'create', 'complete'],
  };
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
