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
