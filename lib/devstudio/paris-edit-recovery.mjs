import {applyExactRepairEdit} from './paris-exact-edit.mjs';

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
 * Proof attempt 2 (2026-12-03) proved both fixes work — and convicted
 * the next stage: the planner's proposal fidelity. Its replace block
 * for the same file arrived in two forms across 39 turns: correctly
 * decoded but spliced from non-adjacent source regions (the planner
 * reconstructs from a truncated, JSON-rendered excerpt instead of
 * copying contiguous bytes), and literal-escaped (line breaks emitted
 * as the two characters "\n", copied from the JSON-serialized prompt —
 * the mixed form decodes back to the intended block with one unescape
 * pass). Neither form can byte-match, and the two forms keyed the
 * budget separately. This module therefore also provides:
 *
 * 3. decodeLiteralEscapedBlock / literalEscapeCandidates /
 *    normalizeEscapedProposal — recover a proposal whose line breaks
 *    were transcribed as literal escape sequences. Decoding is only
 *    ever a candidate: the caller accepts a decoded form solely when
 *    it then matches the current source uniquely (exact or anchored),
 *    and the budget identity is computed on the fully normalized
 *    block, so escaping variants of one intended edit share a single
 *    budget.
 *
 * 4. correctiveSourceSpan — when a block still cannot be found, the
 *    blocked observation can carry the file's ACTUAL current bytes
 *    around the proposal's most distinctive line, so the planner
 *    copies from real text instead of regenerating its reconstruction.
 *
 * 5. The barred-edit registry (below) — the fresh proof's attempts 1
 *    and 2 (2026-12-04 / 2026-12-06) showed the reactive fixes are not
 *    enough: with the breaker in place the planner still re-proposed
 *    the same fabricated tail block until the breaker settled it,
 *    because no mechanism ever removed the doomed edit from its
 *    reachable action set. Once an edit earns a 'stop', it is barred
 *    for the rest of the repair (checkpoint-persisted, so the bar
 *    survives rebases into later attempts) and re-proposals — exact or
 *    line-overlap variants — are rejected before any execution.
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
 * and the source block in its fully normalized form (see
 * normalizeEscapedProposal — proof attempt 2's escaping variants of one
 * intended edit keyed separately and fragmented the budget). The
 * replacement text is deliberately not part of the identity — when the
 * block itself cannot be found (or is ambiguous), changing the
 * replacement cannot make the edit succeed.
 */
export function replaceActionKey(action) {
  if (!action || action.type !== 'replace') return null;
  if (typeof action.path !== 'string' || typeof action.old !== 'string') return null;
  return 'replace:' + JSON.stringify([action.path, normalizeEscapedProposal(action.old)]);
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

/**
 * Strategy circuit breaker (PARIS RECOVERY, 2026-12-05). checkReplaceBudget
 * stops each individual repeated edit, but the planner loop previously only
 * recorded a STRATEGY CHANGE REQUIRED observation and continued, so a
 * planner that never adapts burned its whole turn budget re-proposing the
 * same blocked edit (fresh proof, 2026-12-04: the same tail-anchored
 * replace proposed for 39 of 40 turns, settling at the planning deadline).
 * Accumulate 'stop' decisions across the repair; at the limit the engineer
 * aborts with a distinct blocked reason instead of burning the budget.
 * Any successful write resets the count: the strategy produced a change.
 */
export const STRATEGY_STOP_LIMIT = 3;
export function initialStrategyStopState() {
  return {stops: 0};
}
export function recordStrategyStop(state, decision) {
  const stops = Number.isInteger(state?.stops) && state.stops >= 0 ? state.stops : 0;
  return {stops: decision === 'stop' ? stops + 1 : stops};
}
export function strategyBreakerTripped(state) {
  const stops = Number.isInteger(state?.stops) && state.stops >= 0 ? state.stops : 0;
  return stops >= STRATEGY_STOP_LIMIT;
}

/**
 * One conservative unescape pass over a planner-emitted block: only the
 * line-break family of escapes (\n, \r, \t and the escaped backslash
 * itself) is decoded; any other backslash sequence is left byte-exact.
 * Returns null when the value carries no such escape or decoding would
 * change nothing.
 */
function unescapePass(value) {
  if (typeof value !== 'string' || !/\\[nrt\\]/.test(value)) return null;
  const decoded = value.replace(/\\(.)/g, (match, ch) =>
    ch === 'n' ? '\n' : ch === 'r' ? '\r' : ch === 't' ? '\t' : ch === '\\' ? '\\' : match);
  return decoded !== value ? decoded : null;
}

/**
 * Recover a block whose line breaks were transcribed as literal escape
 * sequences — the planner copied source text out of the JSON-serialized
 * prompt, where real line breaks appear as the two characters "\n", and
 * emitted some or all of them un-decoded (proof attempt 2 recorded a
 * mixed form: some breaks real, some literal; one pass restored the
 * intended block exactly). Returns the decoded block, or null when the
 * value is not that artifact: no eligible escape, or the decoded form
 * exposes no additional real line breaks (a block that merely contains
 * an escape sequence as content — a string literal, a regex — is not a
 * transcription artifact and is never rewritten). Decoding is only a
 * candidate generator: callers must still require a unique match
 * against the current source before any decoded form is applied.
 */
export function decodeLiteralEscapedBlock(value) {
  const decoded = unescapePass(value);
  if (decoded === null) return null;
  if (decoded.split('\n').length <= value.split('\n').length) return null;
  return decoded;
}

/**
 * The fully normalized form of a proposed block: literal-escape
 * decoding applied to a fixpoint (bounded at 3 passes for multiply
 * escaped emissions). Used for the replace budget identity, so every
 * escaping variant of one intended edit shares a single budget.
 */
export function normalizeEscapedProposal(value) {
  let current = value;
  for (let i = 0; i < 3; i += 1) {
    const decoded = typeof current === 'string' ? decodeLiteralEscapedBlock(current) : null;
    if (decoded === null) break;
    current = decoded;
  }
  return current;
}

/**
 * Decoded variants of a replace proposal, most faithful first: level 1
 * undoes one literal-escape transcription, level 2 a doubly escaped
 * one. The replacement is decoded in lockstep with the old block (the
 * pair was emitted in one transcription); a side that does not decode
 * at a level keeps its previous form. A clean proposal yields no
 * candidates, so the raw path is untouched for well-formed edits.
 */
export function literalEscapeCandidates(action) {
  if (!action || typeof action.old !== 'string' ||
      typeof action.replacement !== 'string') return [];
  const candidates = [];
  let old = action.old;
  let replacement = action.replacement;
  for (let level = 0; level < 2; level += 1) {
    const nextOld = decodeLiteralEscapedBlock(old);
    if (nextOld === null) break;
    old = nextOld;
    const nextReplacement = decodeLiteralEscapedBlock(replacement);
    if (nextReplacement !== null) replacement = nextReplacement;
    candidates.push({old, replacement});
  }
  return candidates;
}

/**
 * The file's actual current bytes around a block that could not be
 * found, for a corrective observation the planner can act on: try the proposal's
 * distinctive lines longest-first, skipping absent or uniquely matched oversized lines.
 * Require each present candidate to appear exactly once (trimmed comparison), and
 * return the surrounding window of real lines. Fails
 * closed (null) when no trustworthy anchor exists — a generic re-read
 * directive is then the honest feedback, never a guessed span.
 */
export function correctiveSourceSpan(source, original) {
  if (typeof source !== 'string' || typeof original !== 'string' || !original.length)
    return null;
  const proposed = original.split('\n').map(line => line.trim()).filter(line => line.length > 0);
  if (!proposed.length) return null;
  const lines = source.split('\n');
  const trimmedLines = lines.map(line => line.trim());
  // A stale or fabricated longest line must not hide a still-current anchor.
  // Never fall back past an ambiguous match: that would guess between spans.
  const maxChars = 1200;
  let at = -1;
  for (const anchor of [...new Set(proposed)].sort((a, b) => b.length - a.length)) {
    if (anchor.length < 8) break;
    const first = trimmedLines.indexOf(anchor);
    if (first === -1) continue;
    if (trimmedLines.indexOf(anchor, first + 1) !== -1) return null;
    if (lines[first].length > maxChars) continue;
    at = first;
    break;
  }
  if (at === -1) return null;
  const radius = Math.min(20, Math.max(2, proposed.length));
  // Keep complete contiguous lines. Truncating code units or joining disjoint
  // source would give the planner another operand that cannot match the blob.
  let from = Math.max(0, at - radius);
  let to = Math.min(lines.length - 1, at + radius);
  let length = to - from;
  for (let i = from; i <= to; i++) length += lines[i].length;
  while (length > maxChars) {
    if (at - from >= to - at) {
      length -= lines[from].length + 1;
      from++;
    } else {
      length -= lines[to].length + 1;
      to--;
    }
  }
  return {
    anchorLine: at + 1,
    fromLine: from + 1,
    toLine: to + 1,
    text: lines.slice(from, to + 1).join('\n'),
  };
}

/**
 * Barred-edit registry (PARIS RECOVERY, 2026-12-06). The strategy breaker
 * bounds how long a non-adapting planner can burn, but every response to
 * a doomed edit was still advisory: the planner's reachable action set
 * never changed, so the fresh proof's attempts 1 and 2 both spent their
 * turns re-proposing one fabricated tail-anchored replace (attempt 2's
 * checkpoint: the identical key twice in editHistory, blocked twice,
 * rejected twice more, breaker settle). Once checkReplaceBudget first
 * returns 'stop' for an edit, the caller bars it here: the edit's key
 * and its old block's distinctive lines are persisted in the repair
 * checkpoint, and any later proposal of that key — or of a variant whose
 * old block shares most of its lines (attempt 1 also emitted the same
 * block with a hallucinated function name, keying the budget separately)
 * — is rejected BEFORE any file read or applier execution, consumes no
 * strategy stop, and counts toward a separate repeat limit. Repeats no longer settle the repair (2026-12-16): each barred repeat
 * forces a re-read of the actual file and a new grounded anchor. Because the registry lives in the checkpoint,
 * an edit can be executed at most twice (apply + redirect) across the
 * whole repair, including rebased later attempts. A successful write to
 * a path clears that path's barred entries, mirroring the edit-history
 * rationale: the file changed, so prior block verdicts no longer
 * describe its content. The repeat counter is NOT reset by writes — it
 * is the loop guard for the whole repair.
 */
export const BARRED_REPEAT_LIMIT = 2;

export function initialBarredEditState() {
  return {entries: [], repeats: 0};
}

function sanitizedBarredEntries(state) {
  const entries = Array.isArray(state?.entries) ? state.entries : [];
  const clean = [];
  for (const entry of entries) {
    if (!entry || typeof entry.key !== 'string' || typeof entry.path !== 'string') continue;
    const lines = Array.isArray(entry.lines)
      ? entry.lines.filter(line => typeof line === 'string').slice(0, 64) : [];
    clean.push({key: entry.key, path: entry.path, lines,
      ...(entry.recheckSource === true ? {recheckSource: true} : {})});
  }
  return clean;
}

function sanitizedBarredRepeats(state) {
  return Number.isInteger(state?.repeats) && state.repeats >= 0 ? state.repeats : 0;
}

export function normalizeBarredEditState(state) {
  return {entries: sanitizedBarredEntries(state), repeats: sanitizedBarredRepeats(state)};
}

/** The distinctive lines of a proposed old block, in the same fully
 * normalized form the budget identity uses, so escaping variants of one
 * intended edit share one barred entry. */
/**
 * The DISTINCTIVE lines of a proposed old block: substantive source
 * lines only. Purely structural lines (braces, brackets, closers) and
 * very short lines are boilerplate shared by unrelated nearby edits,
 * so they never enter the fingerprint — otherwise a legitimate
 * different edit to the same region would match as a "variant" of a
 * barred edit purely on shared scaffolding.
 */
export function barredEditLines(action) {
  if (!action || typeof action.old !== 'string') return [];
  return [...new Set(normalizeEscapedProposal(action.old)
    .split('\n').map(line => line.trim())
    .filter(line => line.length >= 8 && !/^[\s{}()[\];,]+$/.test(line)))];
}

export function recordBarredEdit(state, action) {
  const key = replaceActionKey(action);
  const base = normalizeBarredEditState(state);
  if (!key || base.entries.some(entry => entry.key === key)) return base;
  return {
    entries: [...base.entries, {key, path: action.path, lines: barredEditLines(action)}],
    repeats: base.repeats,
  };
}

/**
 * Whether a replace proposal is barred: an exact key match, or a
 * same-path variant whose old block shares at least 60% of both
 * DISTINCTIVE line set with a barred entry, with at least 2 shared
 * distinctive lines (the hallucinated-name variant of the proof's tail
 * block shares 3 of its 4 distinctive lines — only the function-name
 * line differs). Blocks with fewer than 2 distinctive lines are too
 * small to fingerprint safely and only ever match by exact key.
 */
export function barredEditMatch(state, action) {
  const key = replaceActionKey(action);
  if (!key) return null;
  const base = normalizeBarredEditState(state);
  const exact = base.entries.find(entry => entry.key === key);
  if (exact) return {entry: exact, via: 'key'};
  const lines = barredEditLines(action);
  if (lines.length >= 2) {
    const mine = new Set(lines);
    for (const entry of base.entries) {
      if (entry.path !== action.path || entry.lines.length < 2) continue;
      const theirs = new Set(entry.lines);
      let shared = 0;
      for (const line of mine) if (theirs.has(line)) shared += 1;
      if (shared >= 2 && shared / Math.max(mine.size, theirs.size) >= 0.6) return {entry, via: 'variant'};
    }
  }
  return null;
}

/** Similarity and verdicts from a different base require a current source read.
 * Return the checked blob for the normal commit/readback path. */
export async function checkBarredEditSource(state, action, read) {
  const match = barredEditMatch(state, action);
  if (!match || (match.via === 'key' && !match.entry.recheckSource))
    return {barred: match, source: null, edit: null};
  const source = await read(action.path);
  let edit = applyExactRepairEdit(source.content, action.old, action.replacement);
  if (!edit.ok && edit.reason === 'SOURCE_BLOCK_NOT_FOUND') {
    edit = applyAnchoredRepairEdit(source.content, action.old, action.replacement);
    if (!edit.ok && edit.reason === 'SOURCE_BLOCK_NOT_FOUND') {
      for (const candidate of literalEscapeCandidates(action)) {
        let recovered = applyExactRepairEdit(source.content, candidate.old, candidate.replacement);
        if (!recovered.ok && recovered.reason === 'SOURCE_BLOCK_NOT_FOUND')
          recovered = applyAnchoredRepairEdit(source.content, candidate.old, candidate.replacement);
        if (recovered.ok) { edit = recovered; break; }
      }
    }
  }
  return {barred: edit.ok ? null : match, source, edit: edit.ok ? edit : null};
}

/**
 * Seed the registry from a loaded edit history: any edit already
 * blocked at least twice has already earned its 'stop', so it is
 * barred from the start of a continuation or rebased attempt — the
 * rebased proof attempt must not get two fresh executions of an edit
 * the previous attempt already burned. Keys are the budget's own
 * serialized form ('replace:' + JSON [path, old]); a malformed key is
 * skipped, never guessed. Idempotent: entries already barred stay.
 */
export function seedBarredEditsFromHistory(state, history) {
  let next = normalizeBarredEditState(state);
  const counts = new Map();
  for (const item of Array.isArray(history) ? history : []) {
    if (typeof item === 'string') counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  for (const [key, count] of counts) {
    if (count < 2 || next.entries.some(entry => entry.key === key)) continue;
    let parsed = null;
    try { parsed = JSON.parse(key.slice('replace:'.length)); } catch { parsed = null; }
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || typeof parsed[1] !== 'string') continue;
    next = {
      entries: [...next.entries, {
        key,
        path: parsed[0],
        lines: barredEditLines({type: 'replace', path: parsed[0], old: parsed[1]}),
      }],
      repeats: next.repeats,
    };
  }
  return next;
}

/** A newly admitted generation may inherit rejected attempts, never source
 * trust, writes, branch authority, deadlines, or completed goal evidence. */
export function barredEditsForAdmittedRebase(history, attempt, newBaseSha) {
  if (!Array.isArray(history)) return undefined;
  const entry = history.findLast(event =>
    event?.event === 'unmodified-planner-generation-rebased' && event.attempt === attempt);
  const checkpoint = entry?.checkpoint;
  if (!checkpoint || checkpoint.writes !== 0 || checkpoint.changedFiles?.length || checkpoint.commits?.length)
    return undefined;
  const registry = seedBarredEditsFromHistory(checkpoint.barredEdits, checkpoint.editHistory);
  if (/^[a-f0-9]{40}$/.test(newBaseSha) && checkpoint.baseSha === newBaseSha) return registry;
  return {...registry, entries: registry.entries.map(entry => ({...entry, recheckSource: true}))};
}

export function recordBarredRepeat(state) {
  const base = normalizeBarredEditState(state);
  return {entries: base.entries, repeats: base.repeats + 1};
}

export function barredRepeatTripped(state) {
  return sanitizedBarredRepeats(state) >= BARRED_REPEAT_LIMIT;
}

export function clearBarredEditsForPath(state, path) {
  const base = normalizeBarredEditState(state);
  return {entries: base.entries.filter(entry => entry.path !== path), repeats: base.repeats};
}

export function clearReplaceHistoryForPath(history, path) {
  // Keys are 'replace:' + JSON.stringify([path, old]); the prefix pins
  // the exact serialized path element (including its closing quote and
  // the element separator) so a sibling path sharing a prefix string
  // ('lib/a.ts' vs 'lib/a.ts2') is never cleared by mistake.
  const prefix = 'replace:' + JSON.stringify([path]).slice(0, -1) + ',';
  return history.filter(item => typeof item !== 'string' || !item.startsWith(prefix));
}
/**
 * Grounded-anchor check (2026-12-16 proof a2428889): the planner
 * hallucinated a short anchor ("tool 8") that appears nowhere in the
 * target file, burned its replace budget on SOURCE_BLOCK_NOT_FOUND,
 * wandered into search fallback, repeated the barred edit and settled
 * with zero writes. A replace anchor is grounded only when its exact
 * normalized block — or at least one distinctive line of it — appears
 * in the verified excerpt already read for that same path. Ungrounded
 * anchors must not execute or burn budget/barred state: the caller
 * re-reads the actual file, shows its real text, and the planner must
 * copy a new anchor from those bytes. An anchor that is real but sits
 * outside the truncated excerpt is recovered by the caller's full-file
 * check, never by guessing.
 */
export function groundedReplaceAnchor(action, verifiedExcerpts = []) {
  if (!action || action.type !== 'replace' || typeof action.path !== 'string' ||
      typeof action.old !== 'string' || !action.old.length)
    return {grounded:false, reason:'INVALID_ANCHOR'};
  const entry = (Array.isArray(verifiedExcerpts) ? verifiedExcerpts : [])
    .filter(item => item?.path === action.path && typeof item?.excerpt === 'string')
    .at(-1);
  if (!entry) return {grounded:false, reason:'NO_VERIFIED_EXCERPT'};
  const old = normalizeEscapedProposal(action.old);
  if (entry.excerpt.includes(old)) return {grounded:true, reason:'EXACT_IN_EXCERPT'};
  const excerptLines = new Set(entry.excerpt.split('\n').map(line => line.trim()));
  const distinctive = barredEditLines(action);
  if (distinctive.some(line => excerptLines.has(line)))
    return {grounded:true, reason:'DISTINCTIVE_LINE_IN_EXCERPT'};
  // Short anchors have no distinctive lines; they are grounded only by
  // literal presence in the verified excerpt (handled above).
  return {grounded:false, reason:'ANCHOR_NOT_IN_VERIFIED_EXCERPT'};
}

/** Whether a proposed anchor exists in the full current file content,
 * exact or anchored-unique. Used to recover a real anchor that fell
 * outside the truncated verified excerpt after a forced re-read. */
export function anchorExistsInSource(source, action) {
  if (typeof source !== 'string' || !action || typeof action.old !== 'string') return false;
  const replacement = typeof action.replacement === 'string' ? action.replacement : '';
  if (applyExactRepairEdit(source, action.old, replacement).ok) return true;
  if (applyAnchoredRepairEdit(source, action.old, replacement).ok) return true;
  return literalEscapeCandidates(action).some(candidate =>
    applyExactRepairEdit(source, candidate.old, candidate.replacement).ok ||
    applyAnchoredRepairEdit(source, candidate.old, candidate.replacement).ok);
}
