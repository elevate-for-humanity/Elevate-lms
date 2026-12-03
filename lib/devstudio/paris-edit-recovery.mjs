/** Deterministic recovery for blocked PARIS exact edits.
 *
 * Proof attempt 1 (2026-12-01) failed at the patch stage: the planner's
 * exact-match replace on lib/video/process-video-job.ts returned
 * SOURCE_BLOCK_NOT_FOUND eight times, identically, and nothing changed
 * its strategy. This module provides the two root fixes:
 *
 * 1. applyAnchoredRepairEdit — after a blocked exact replace, the caller
 *    re-reads the file and retries with an anchored, line-range replace:
 *    the intended block is located by its lines, compared trimmed, so a
 *    block that drifted only in per-line leading/trailing whitespace
 *    (the usual excerpt-copy failure) still matches — uniquely, or the
 *    edit fails closed exactly like the exact editor.
 *
 * 2. replaceActionKey / checkReplaceBudget — a repeated identical
 *    blocked edit is a planner loop, not new information. The first
 *    repeat redirects the planner with a strategy-change directive; the
 *    second repeat stops the action before it executes.
 *
 * Neither helper grants write authority: path authorization, blob SHA
 * checks and commit readback stay with the caller, and a successful
 * anchored edit is written through the same writeFile path as an exact
 * edit.
 */

function invalidOperands(source, original, replacement) {
  if (typeof source !== 'string' || typeof original !== 'string' ||
      !original.length || typeof replacement !== 'string')
    return true;
  // Mirror applyExactRepairEdit: raw NUL is a binary marker and unpaired
  // surrogates cannot survive UTF-8 encoding.
  const unpairedSurrogate = /[\uD800-\uDFFF]/u;
  return [source, original, replacement].some(
    value => value.includes('\u0000') || unpairedSurrogate.test(value));
}

/**
 * Anchored line-range replace. Finds the unique span of source lines
 * whose trimmed contents equal the original block's trimmed lines, and
 * replaces that whole span with `replacement`. Fails closed with the
 * same reason vocabulary as applyExactRepairEdit.
 */
export function applyAnchoredRepairEdit(source, original, replacement) {
  if (invalidOperands(source, original, replacement))
    return {ok:false, reason:'INVALID_EXACT_EDIT'};

  // A trailing newline is a terminator of the last matched line, not a
  // requirement for an additional blank source line.
  const includesFinalTerminator = original.endsWith('\n');
  const pattern = (includesFinalTerminator ? original.slice(0, -1) : original).split('\n').map(line => line.trim());
  if (!pattern.some(line => line.length > 0))
    return {ok:false, reason:'INVALID_EXACT_EDIT'};

  // Line start offsets so the matched span can be spliced byte-exactly;
  // preserve the final terminator unless it is explicitly part of the anchor.
  const lines = source.split('\n');
  const starts = new Array(lines.length);
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    starts[i] = offset;
    offset += lines[i].length + 1;
  }

  const spans = [];
  for (let i = 0; i + pattern.length <= lines.length; i += 1) {
    let matches = true;
    for (let j = 0; j < pattern.length; j += 1) {
      if (lines[i + j].trim() !== pattern[j]) { matches = false; break; }
    }
    if (matches && (!includesFinalTerminator || i + pattern.length < lines.length)) spans.push(i);
  }
  if (spans.length === 0) return {ok:false, reason:'SOURCE_BLOCK_NOT_FOUND'};
  if (spans.length > 1) return {ok:false, reason:'SOURCE_BLOCK_AMBIGUOUS'};

  const startLine = spans[0];
  const endLine = startLine + pattern.length - 1;
  const start = starts[startLine];
  // Preserve the source's line-ending convention for inserted lines.
  // A mixed-ending span has no unambiguous
  // convention for inserted lines; require a fresh exact edit instead.
  const endings = new Set();
  for (let i = startLine; i <= endLine && i < lines.length - 1; i += 1)
    endings.add(lines[i].endsWith('\r') ? '\r\n' : '\n');
  if (endings.size > 1) return {ok:false, reason:'SOURCE_BLOCK_NOT_FOUND'};
  const eol = endings.values().next().value ??
    (startLine > 0 && lines[startLine - 1].endsWith('\r') ? '\r\n' : '\n');
  const end = includesFinalTerminator ? starts[endLine + 1] :
    starts[endLine] + lines[endLine].length -
    (endLine < lines.length - 1 && lines[endLine].endsWith('\r') ? 1 : 0);
  const normalized = replacement.replace(/\r\n/g, '\n');
  if (normalized.includes('\r')) return {ok:false, reason:'INVALID_EXACT_EDIT'};
  return {ok:true, content: source.slice(0, start) + normalized.replace(/\n/g, eol) + source.slice(end), via:'anchored'};
}

/**
 * Identity of a replace edit for repetition purposes: the target path
 * and the exact source block. The replacement text is deliberately not
 * part of the identity — when the block itself cannot be found (or is
 * ambiguous), changing the replacement cannot make the edit succeed.
 */
export function replaceActionKey(action) {
  if (!action || action.type !== 'replace') return null;
  if (typeof action.path !== 'string' || typeof action.old !== 'string') return null;
  return 'replace:' + JSON.stringify([action.path, action.old]);
}

/**
 * Budget for identical blocked edits, mirroring checkInspectionBudget:
 * first block executes ('apply'), the first identical repeat still
 * executes but the planner is redirected with a strategy-change
 * directive ('redirect'), and any further identical repeat is stopped
 * before execution ('stop'). History entries are replaceActionKey
 * strings for edits that were blocked; a successful write to a path
 * clears that path's entries (the file changed, so prior block verdicts
 * no longer describe its content).
 */
export function checkReplaceBudget(history, action) {
  const key = replaceActionKey(action);
  if (!key) return {decision:'not-replace', key:null, prior:0};
  const prior = history.filter(item => item === key).length;
  if (prior >= 2) return {decision:'stop', key, prior};
  if (prior === 1) return {decision:'redirect', key, prior};
  return {decision:'apply', key, prior};
}

export function clearReplaceHistoryForPath(history, path) {
  // Keys are 'replace:' + JSON.stringify([path, old]); the prefix pins
  // the exact serialized path element (including its closing quote and
  // the element separator) so a sibling path sharing a prefix string
  // ('lib/a.ts' vs 'lib/a.ts2') is never cleared by mistake.
  const prefix = 'replace:' + JSON.stringify([path]).slice(0, -1) + ',';
  return history.filter(item => typeof item !== 'string' || !item.startsWith(prefix));
}
