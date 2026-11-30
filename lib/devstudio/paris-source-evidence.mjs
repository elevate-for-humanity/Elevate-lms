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
  const head = Math.floor(available * 2 / 3);
  const tail = excerpt.length - (available - head);
  // Keep the UTF-16 budget, but never retain half of a supplementary character.
  const splitsPair = index => /[\uD800-\uDBFF]/.test(excerpt[index - 1]) &&
    /[\uDC00-\uDFFF]/.test(excerpt[index]);
  const headEnd = splitsPair(head) ? head - 1 : head;
  const tailStart = splitsPair(tail) ? tail + 1 : tail;
  return excerpt.slice(0, headEnd) + marker + excerpt.slice(tailStart);
}

export function rememberVerifiedRepairSource(previous = [], {path, sha, excerpt}) {
  if (typeof path !== 'string' || !path || !/^[a-f0-9]{40}$/.test(String(sha)) ||
      typeof excerpt !== 'string' || !excerpt)
    throw Error('PARIS_VERIFIED_SOURCE_EVIDENCE_INVALID');
  const valid = Array.isArray(previous) ? previous.filter(entry =>
    entry && typeof entry.path === 'string' && entry.path !== path &&
    /^[a-f0-9]{40}$/.test(String(entry.sha)) && typeof entry.excerpt === 'string') : [];
  return [...valid, {path, sha, excerpt: boundedExcerpt(excerpt)}].slice(-MAX_FILES);
}

export function discardChangedRepairSource(previous = [], path) {
  return (Array.isArray(previous) ? previous : []).filter(entry => entry?.path !== path);
}

/** Source evidence stays most recent for context-budget trimming. */
export function repairPlannerObservations(observations = [], verifiedSources = []) {
  const recent = Array.isArray(observations) ? observations.slice(-6) : [];
  const sources = (Array.isArray(verifiedSources) ? verifiedSources : []).filter(entry =>
    entry && typeof entry.path === 'string' &&
    /^[a-f0-9]{40}$/.test(String(entry.sha)) && typeof entry.excerpt === 'string')
    .slice(-MAX_FILES).map(entry =>
      'VERIFIED_SOURCE ' + entry.path + ' (blob ' + entry.sha + '), truncated excerpt; read exact file again if more context is required:\n' +
      boundedExcerpt(entry.excerpt));
  return [...recent, ...sources];
}
