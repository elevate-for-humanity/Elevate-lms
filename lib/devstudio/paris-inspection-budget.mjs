import {DISCOVERABLE_REPAIR_SOURCE, discoveryPathTerms, failedCheckDiscoveryFocus, rankSourcePaths, rememberSourcePaths, workflowLogPathReferences} from './paris-source-discovery.mjs';
import {isApplicationSourceCorrection} from './paris-repair-deliverables.mjs';
const RECOVERABLE_DIRECTORY_SOURCE = /^(?:apps|lib|components|workers|remotion-src)\/[a-zA-Z0-9_./[\]()-]+$/;
/** Deterministic, durable limit on unproductive PARIS discovery loops.
 * This is only a planner budget guard; it grants no repository write authority.
 */
export function inspectActionKey(action) {
  if (!action || !['search','list','read','workflow_log'].includes(action.type)) return null;
  const target = action.type === 'search' ? action.query : action.type === 'workflow_log' ? String(action.runId)+':'+String(action.jobId) : action.path;
  // GitHub tree paths are case-sensitive. A rejected wrong-case lookup must
  // not exhaust the inspection budget for the real file or directory.
  const normalized = String(target ?? '').trim().replace(/\s+/g, ' ');
  if (action.type === 'read' || action.type === 'list') return action.type + ':' + normalized;
  // Search ranking treats exact repository paths as case-sensitive, even when
  // natural-language search terms are case-insensitive. Keep legacy keys for
  // ordinary and lowercase queries; distinguish explicitly cased path hints.
  const exactPaths = action.type === 'search' ? workflowLogPathReferences(normalized) : [];
  const caseSensitive = exactPaths.filter(path => path !== path.toLowerCase());
  return action.type + ':' + normalized.toLowerCase() +
    (caseSensitive.length ? ':exact-paths:' + JSON.stringify(caseSensitive) : '');
}

export function checkInspectionBudget(history, action) {
  const key = inspectActionKey(action);
  if (!key) return {decision:'not-inspection',key:null};
  let prior = history.filter(item => item === key).length;
  // Canonical target budget (owner order, Jan 1, 2027 — the planner
  // must not loop): the budget used to count each action TYPE's key
  // separately, so the planner could circle one file forever through
  // variants — read the file, list its path, search a query naming the
  // same file, re-read it — without any single key reaching the stop
  // threshold, until the generation died as
  // PARIS_PLANNER_REPEATED_INSPECTION (131 failures) or NO_PROGRESS.
  // Inspections of the same TARGET now share one budget, whichever
  // action type carried them: read/list of the same path are one
  // target, and a search whose query names an exact repository path
  // counts against that path's target. Distinct files keep distinct
  // budgets — this removes the loop, never the checking.
  if (action.type === 'read' || action.type === 'list') {
    const target = String(action.path ?? '').trim().replace(/\s+/g, ' ');
    if (target) {
      const targetPrior = history.filter(item => item === 'read:' + target || item === 'list:' + target).length;
      if (targetPrior > prior) prior = targetPrior;
    }
  } else if (action.type === 'search') {
    const normalized = String(action.query ?? '').trim().replace(/\s+/g, ' ');
    const exactPaths = workflowLogPathReferences(normalized).filter(path => path !== path.toLowerCase());
    if (exactPaths.length) {
      const targetPrior = history.filter(item => {
        if (!item.startsWith('search:') || !item.includes(':exact-paths:')) return false;
        try {
          const named = JSON.parse(item.slice(item.indexOf(':exact-paths:') + ':exact-paths:'.length));
          return Array.isArray(named) && named.some(path => exactPaths.includes(path));
        } catch { return false; }
      }).length;
      if (targetPrior > prior) prior = targetPrior;
    }
  }
  if (prior >= 2) return {decision:'stop',key};
  if (prior === 1) return {decision:'redirect',key};
  return {decision:'inspect',key};
}

/**
 * Deterministically recover from a repeated unsuccessful search using filenames
 * already returned by the trusted repository tree. Never guess a new file or
 * relax path authorization: the normal readFile guard still validates the path.
 */
export function recoverRepeatedInspection(history, action, observations = [], discoveredFiles = [], task = '') {
  if (!action || !['search','list','read','workflow_log'].includes(action.type) ||
      checkInspectionBudget(history, action).decision === 'inspect') return null;

  // Only use concrete files discovered by the authenticated branch inventory.
  // Never derive a path from a user goal, log contents or model guess.
  const candidates = [...discoveredFiles];
  for (const observation of [...observations].reverse()) {
    const line = String(observation);
    const search = line.match(/^SEARCH [^\n]*Candidate filenames from the task branch: (\[[^\n]*\])/);
    // A rejected read can append the authenticated directory inventory to its
    // feedback observation, separated by a literal "\\n" or a real newline.
    // Do not interpret a nested LIST within an unrelated log as tree evidence.
    const trustedListLine = line.startsWith('READ_REJECTED ')
      ? line.split(/\\n|\n/).find(part => part.startsWith('LIST ')) ?? ''
      : line;
    const listed = trustedListLine.match(/^LIST [^:]*: (\[[^\n]*\])/);
    try {
      if (search) candidates.push(...JSON.parse(search[1]));
      if (listed) candidates.push(...JSON.parse(listed[1])
        .filter(entry => entry?.type === 'file').map(entry => entry.path));
    } catch { /* Malformed observations cannot grant source authority. */ }
  }
  // When a diagnostic goal is known, never walk arbitrary unrelated files or
  // assertion suites simply because they were discovered earlier. Rank only
  // previously authenticated application filenames against the current defect;
  // zero relevant candidates means fail closed, not a fabricated repair.
  // Apply the durable inventory eligibility rules before the ranking cap.
  // Ineligible paths and binary fixtures must not consume inspection slots.
  const eligible = [...new Set(candidates)].filter(path =>
    rememberSourcePaths([], [path]).length > 0 &&
    checkInspectionBudget(history, {type:'read',path}).decision === 'inspect');
  const applicationCandidates = eligible.filter(path => isApplicationSourceCorrection(path) &&
    !/(?:^|\/)(?:__tests__\/|[^/]+\.(?:test|spec)\.[a-z0-9]+$)/i.test(path));
  // The log reader already intersected exact filenames with the allowed branch
  // tree. A generic failed step such as Typecheck may not name the actual file.
  // Only standalone reader receipts can prioritize existing durable inventory;
  // raw log text, nested markers and invented paths cannot add a candidate.
  const verifiedInventory = new Set(discoveredFiles);
  const exact = new Set();
  for (const observation of observations) {
    const receipt = String(observation).match(/^WORKFLOW_SOURCE_PATHS: authenticated current-branch filenames (\[[^\r\n]*\])\. Inspect these exact files before editing\.$/);
    if (!receipt) continue;
    try {
      const paths = JSON.parse(receipt[1]);
      if (Array.isArray(paths)) for (const path of paths)
        if (typeof path === 'string' && verifiedInventory.has(path)) exact.add(path);
    } catch { /* Invalid receipts cannot prioritize a path. */ }
  }
  // Durable inventory is recency-ordered by later searches, not by diagnostic
  // importance. Preserve the authenticated log reader's original ordering.
  const eligibleApplicationPaths = new Set(applicationCandidates);
  const exactCandidates = [...exact].filter(path => eligibleApplicationPaths.has(path));
  const ranked = task ? [...exactCandidates, ...rankSourcePaths(task, applicationCandidates
    .filter(path => !exact.has(path))
    .map(path => ({type:'blob',path})), task)] : eligible;
  for (const path of ranked) {
    return {type:'read',path};
  }
  return null;
}


/**
 * On a truncated authenticated GitHub tree, a repeated source inspection may
 * exhaust every discovered file. Try one relevant parent directory from that
 * tree instead of repeating the same doomed planner action. The caller must
 * apply its existing directory authorization guard; this grants no authority.
 */
export function recoverRepeatedDirectoryInspection(history, action, tree = [], task = '', allowDirectory = /** @type {(path: string) => boolean} */ (() => false)) {
  if (!Array.isArray(tree) || !String(task).trim() ||
      !['redirect', 'stop'].includes(checkInspectionBudget(history, action).decision)) return null;

  // Authorization and the durable inspection budget must be checked BEFORE
  // ranking/capping. Otherwise 12 exhausted or rejected directories can hide
  // an unvisited, authenticated source directory behind the ranking cap.
  const eligibleDirectory = path => typeof path === 'string' && path.length <= 256 &&
    RECOVERABLE_DIRECTORY_SOURCE.test(path) &&
    !path.includes('..') && !path.includes('/.') && allowDirectory(path) &&
    checkInspectionBudget(history, {type: 'list', path}).decision === 'inspect';

  // Keep one best-ranked authenticated blob per parent. Many files from one
  // already-inspected directory must not crowd out other eligible parents.
  const blobsByParent = new Map();
  for (const entry of tree) {
    if (entry?.type !== 'blob' || typeof entry.path !== 'string' ||
        !(DISCOVERABLE_REPAIR_SOURCE.test(entry.path) ||
          (/[()[\]]/.test(entry.path) && RECOVERABLE_DIRECTORY_SOURCE.test(entry.path))) ||
        entry.path.includes('..') || entry.path.includes('/.')) continue;
    const parent = entry.path.slice(0, entry.path.lastIndexOf('/'));
    if (!eligibleDirectory(parent)) continue;
    if (!blobsByParent.has(parent)) blobsByParent.set(parent, []);
    blobsByParent.get(parent).push(entry);
  }
  const representativeBlobs = [...blobsByParent.values()].map(entries => {
    const best = rankSourcePaths(task, entries, task)[0];
    return best ? {type: 'blob', path: best} : null;
  }).filter(Boolean);
  const rankedPaths = rankSourcePaths(task, representativeBlobs, task);
  const parents = rankedPaths.map(path => path.slice(0, path.lastIndexOf('/')));

  // A tree-only fallback must use the same failed-check focus as blob ranking.
  // Surrounding safety instructions are not diagnostic source evidence.
  const directoryFocus = failedCheckDiscoveryFocus(task) ?? task;
  const terms = new Set((String(directoryFocus).replace(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi, '')
    .replace(/\b[a-f0-9]{7,}\b/gi, '').toLowerCase().match(/[a-z][a-z0-9]{1,}/g) ?? [])
    .filter(term => (term.length >= 3 || term === 'ai') &&
      !['the', 'and', 'for', 'job', 'build', 'repair', 'source', 'confirmed', 'first',
        'preserve', 'not', 'failed', 'error', 'unknown', 'failure', 'data', 'message',
        'severity', 'step'].includes(term)));
  const matchingTreeDirs = tree.filter(entry => entry?.type === 'tree' &&
    eligibleDirectory(entry.path)).map(entry => {
      // Match the blob ranker's compound/acronym tokens and distinct-term scoring.
      // A truncated tree may return only a directory, not its actual source files.
      const parts = discoveryPathTerms(entry.path);
      return {path: entry.path, score: [...terms].filter(term => parts.has(term)).length};
    }).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, 12).map(item => item.path);

  for (const path of [...new Set([...parents, ...matchingTreeDirs])].slice(0, 24)) {
    if (typeof path !== 'string' || path.length > 256 ||
        !RECOVERABLE_DIRECTORY_SOURCE.test(path) ||
        path.includes('..') || path.includes('/.') ||
        !allowDirectory(path)) continue;
    const proposed = {type: 'list', path};
    if (checkInspectionBudget(history, proposed).decision === 'inspect') return proposed;
  }
  return null;
}

// Preserve the existing external helper contract for a narrowly scoped
// repeated search; the generalized recovery is also used by the planner.
export function recoverRepeatedSearch(history, action, observations = []) {
  if (action?.type !== 'search') return null;
  return recoverRepeatedInspection(history, action, observations);
}

/** One inspection key can be recorded per planner turn. Preserve the entire
 * current generation (not a sliding window); reject malformed checkpoints
 * rather than silently forgetting previously inspected source. */
export function restoreInspectionHistory(history, completedTurns) {
  if (!Number.isSafeInteger(completedTurns) || completedTurns < 0)
    throw Error('PARIS_INSPECTION_CHECKPOINT_INVALID');
  if (history == null) return [];
  if (!Array.isArray(history) || history.length > completedTurns ||
      history.some(key => typeof key !== 'string' || !/^(read|list|search|workflow_log):/.test(key)))
    throw Error('PARIS_INSPECTION_CHECKPOINT_INVALID');
  return [...history];
}

/** Content edits invalidate only the changed file. A newly created path
 * also changes branch directory and filename discovery evidence. */
export function invalidateInspectionPath(history, path, created = false) {
  for (let i = history.length - 1; i >= 0; i--) {
    const key = history[i];
    const directory = key.startsWith('list:') ? key.slice(5).replace(/\/$/, '') : null;
    if (key === 'read:' + path || (created && (key.startsWith('search:') ||
        (directory !== null && (!directory || path.startsWith(directory + '/'))))))
      history.splice(i, 1);
  }
}
