/**
 * Durable, bounded source excerpts for PARIS planner continuations.
 * Only the authenticated GitHub readFile() success path may create entries.
 * General diagnostic observations roll over after eight turns; exact source
 * evidence must not disappear with unrelated workflow/search diagnostics.
 */
const MAX_FILES = 2;
const MAX_EXCERPT_CHARS = 2400;

// Keep the beginning of the focused read (including its diagnostic anchor)
// and the end, rather than silently dropping the final source statements.
function boundedExcerpt(excerpt) {
  if (excerpt.length <= MAX_EXCERPT_CHARS) return excerpt;
  const marker = '\n…[durable source excerpt omitted]…\n';
  const available = MAX_EXCERPT_CHARS - marker.length;
  let head = Math.floor(available * 2 / 3);
  // Cuts must land on code points, not UTF-16 code units: when a surrogate
  // pair straddles a cut, move the cut so no lone surrogate reaches a
  // checkpoint or a planner prompt.
  if (excerpt.charCodeAt(head - 1) >= 0xD800 && excerpt.charCodeAt(head - 1) <= 0xDBFF &&
      excerpt.charCodeAt(head) >= 0xDC00 && excerpt.charCodeAt(head) <= 0xDFFF) head -= 1;
  let tailStart = excerpt.length - (available - head);
  if (excerpt.charCodeAt(tailStart) >= 0xDC00 && excerpt.charCodeAt(tailStart) <= 0xDFFF &&
      excerpt.charCodeAt(tailStart - 1) >= 0xD800 && excerpt.charCodeAt(tailStart - 1) <= 0xDBFF) tailStart += 1;
  return excerpt.slice(0, head) + marker + excerpt.slice(tailStart);
}

// Restored checkpoint entries must satisfy the same evidence contract as a
// fresh authenticated read before they consume a bounded source slot.
function isSourceText(value) {
  // A real Unicode code point may use a surrogate pair; a lone surrogate or
  // raw NUL cannot serve as verified UTF-8 source evidence. Escaped source
  // notation (for example a literal backslash-u sequence) remains valid.
  // Code points are inspected directly so the check needs no control
  // characters inside a regular expression.
  if (typeof value !== 'string') return false;
  // Code point iteration preserves valid surrogate pairs. Raw NUL and lone
  // surrogates cannot serve as verified UTF-8 evidence. Escaped notation can.
  for (const char of value) {
    const codePoint = char.codePointAt(0);
    if (codePoint === 0 || (codePoint >= 0xd800 && codePoint <= 0xdfff)) return false;
  }
  return true;
}

function isCanonicalSourcePath(path) {
  // Check identity only; the caller's authenticated path authorization still applies.
  return isSourceText(path) && path.length > 0 && path === path.trim() &&
    !/^[A-Za-z]:/.test(path) && !path.includes('\\') && !path.includes('..') &&
    !path.split('/').some(segment => !segment || segment === '.') &&
    !Array.from(path).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ||
      char === '\u2028' || char === '\u2029');
}

function isVerifiedSource(entry) {
  return entry && isCanonicalSourcePath(entry.path) &&
    typeof entry.sha === 'string' && /^[a-f0-9]{40}$/.test(entry.sha) &&
    isSourceText(entry.excerpt) && entry.excerpt.length > 0;
}

// Restore the most recent valid entry for each exact, case-sensitive path.
// Deduplicate before applying the two-file cap, not after it.
function distinctVerifiedSources(entries) {
  const byPath = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!isVerifiedSource(entry)) continue;
    byPath.delete(entry.path);
    byPath.set(entry.path, entry);
  }
  return [...byPath.values()];
}

export function rememberVerifiedRepairSource(previous = [], {path, sha, excerpt}) {
  if (!isVerifiedSource({path, sha, excerpt}))
    throw Error('PARIS_VERIFIED_SOURCE_EVIDENCE_INVALID');
  const valid = distinctVerifiedSources(previous).filter(entry => entry.path !== path);
  return [...valid, {path, sha, excerpt}].slice(-MAX_FILES).map(entry => ({
    path: entry.path, sha: entry.sha, excerpt: boundedExcerpt(entry.excerpt),
  }));
}

export function discardChangedRepairSource(previous = [], path) {
  return (Array.isArray(previous) ? previous : []).filter(entry => entry?.path !== path);
}

/** The budgeter admits observations from the end of this list first. */
export function repairPlannerObservations(observations = [], verifiedSources = []) {
  // A committed write invalidates both durable evidence (in the caller) and
  // any earlier rolling READ excerpt of that exact path. Filter only the
  // prompt copy; retain checkpoint history and reads made after the write.
  const changed = new Set();
  const reads = new Map();
  const feedback = [];
  const seenFeedback = new Set();
  let rejectedPath;
  let latestRead, priorityRead, latestBlockedBlob;
  let retainedSpan = false;
  const durable = distinctVerifiedSources(verifiedSources).slice(-MAX_FILES);
  const recent = (Array.isArray(observations) ? observations.slice(-6) : [])
    .reverse().filter(observation => {
      if (typeof observation !== 'string') return true;
      const update = observation.match(/^UPDATED ([^\r\n]+); commit (?:[a-f0-9]{40}|created)(?:$| \()/);
      if (update && isCanonicalSourcePath(update[1])) changed.add(update[1]);
      const read = observation.match(/^READ ([^\r\n]+) \(sha ([a-f0-9]{40})\):\n/);
      if (read) {
        if (!reads.has(read[1])) reads.set(read[1],read[2]);
        if (!changed.has(read[1])) latestRead ??= {path: read[1], observation};
        return !changed.has(read[1]);
      }
      const blocked = observation.match(/^REPLACE BLOCKED ([^\r\n]+?): (?:SOURCE_BLOCK_NOT_FOUND|SOURCE_BLOCK_AMBIGUOUS|INVALID_EXACT_EDIT)(?: \(blob ([a-f0-9]{40})\))?;/);
      const stopped = observation.match(/^REPLACE REJECTED ([^\r\n]+?): this identical edit has already been blocked /);
      const path = blocked?.[1] ?? stopped?.[1];
      if (!path || !isCanonicalSourcePath(path)) return true;
      const blob = blocked?.[2];
      const knownBlob = durable.find(entry => entry.path === path)?.sha;
      // Legacy feedback has no blob. Retire it after any subsequent read or write.
      if (changed.has(path) || (reads.has(path) && reads.get(path) !== blob) ||
          (blob && knownBlob && blob !== knownBlob)) return false;
      if (!rejectedPath) {
        rejectedPath = path;
        if (latestRead && latestRead.path !== path) priorityRead = latestRead.observation;
      }
      if (path !== rejectedPath) return true;
      // Prefer the newest corrective span and most recent stop. Multiple copies
      // of either can otherwise consume the CPU window ahead of the actual fix.
      const kind = stopped ? 'stop' : 'blocked';
      const carriesSpan = !!blocked && observation.includes(' ACTUAL CURRENT TEXT of ' + path) && observation.includes('\n');
      if (!seenFeedback.has(kind) && !(stopped && seenFeedback.has('blocked'))) {
        seenFeedback.add(kind);
        if (blocked) { latestBlockedBlob = blob; retainedSpan = carriesSpan; }
        feedback.unshift(observation);
      } else if (carriesSpan && !retainedSpan && blob && blob === latestBlockedBlob) {
        retainedSpan = true;
        feedback.unshift(observation);
      }
      return false;
    }).reverse();
  const sources = durable.map(entry =>
      'VERIFIED_SOURCE ' + entry.path + ' (blob ' + entry.sha + '), truncated excerpt; read exact file again if more context is required:\n' +
      boundedExcerpt(entry.excerpt));
  // Controller directives must survive prompt budgeting. The budgeter
  // admits observations from the END of this list first, and source
  // excerpts are appended after recent diagnostics — so an
  // INSPECTION CLOSED directive left in `recent` was starved out of the
  // budgeted prompt by the excerpts behind it (Dec 15 row 77367650:
  // three forced turns, the model never saw the directive and kept
  // proposing reads). Directives go last so they are admitted first.
  const isDirective = observation => typeof observation === 'string' &&
    /^(?:INSPECTION CLOSED|NO_WRITE_PROGRESS|ANCHOR_NOT_GROUNDED|REPLACE BARRED)[ :]/.test(observation);
  const directives = recent.filter(isDirective);
  const rest = recent.filter(observation => !isDirective(observation));
  return priorityRead
    ? [...rest.filter(observation => observation !== priorityRead), ...sources, ...feedback, priorityRead, ...directives]
    : [...rest, ...sources, ...feedback, ...directives];
}
