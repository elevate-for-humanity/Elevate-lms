/** Goal-part targeting for PARIS repairs (PARIS RECOVERY, 2026-12-06).
 *
 * The fresh proof's goal (row a7e8d23d) declares three bounded parts —
 * a new migration revising claim_video_jobs, an inspection branch at
 * the top of runClaimedVideoJob in lib/video/process-video-job.ts, and
 * tests. Across two attempts the planner attempted NONE of them: it
 * fixated on one fabricated tail-anchored replace, and nothing in the
 * engine connected its proposals to the goal's named parts. The goal
 * was raw prompt text; the only completion check was the generic
 * deliverable shape in paris-repair-deliverables.mjs.
 *
 * This module makes the goal's own structure binding, deterministically:
 *
 * - extractGoalParts parses the numbered items of the goal's bounded
 *   FIX section (the format PARIS goals are authored in) into parts
 *   with the artifacts each part names: file paths, symbols, and a
 *   kind (migration / source / test). A goal without a bounded numbered
 *   list yields no parts and every consumer stays inert, exactly as
 *   before — this gate only binds goals that declare parts.
 * - A part is addressed only by a successful write that matches the
 *   artifact the part names (a create under supabase/migrations/ for a
 *   migration part; a write to the named file whose text carries a
 *   named symbol for a source part; a new regression test for a test
 *   part). Addressed state is persisted in the repair checkpoint by the
 *   caller, so it survives continuations and rebases.
 * - goalPartsDirective renders the outstanding parts for the planner
 *   prompt and for redirect/stop/barred observations, so every engine
 *   refusal points at the work the goal actually requires.
 * - missingGoalParts feeds the completion gate: a repair whose goal
 *   declares parts cannot be staged while a declared part is
 *   unaddressed.
 *
 * This is a targeting and completion control in the same family as
 * missingRepairDeliverables — it is NOT correctness evidence. Whether
 * an addressed part is implemented correctly remains the job of the
 * repair's tests and independent validation, exactly as today.
 */
import {isRegressionTestPath} from './paris-repair-deliverables.mjs';

// Sanity bound far above any authored goal's bounded list. It must never
// silently truncate a declared part out of the completion gate: a part the
// extractor drops is a part completion no longer accounts for.
const MAX_PARTS = 64;
const SECTION_HEADER = /^[A-Z][A-Z0-9 ,&'()/-]{1,}:(\s|$)/;
const NUMBERED_ITEM = /^(\d+)[.)]\s+(.*)$/;
const PATH_TOKEN = /(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}\b/g;
const BACKTICKED = /`([^`\n]{1,80})`/g;
const SNAKE_TOKEN = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const CAMEL_TOKEN = /\b[a-z][a-z0-9]*(?:[A-Z][A-Za-z0-9]*)+\b/g;
// Words that match the symbol shapes but name no artifact.
const SYMBOL_STOPWORDS = new Set([
  'gateVersion',
]);

function uniqueMatches(text, pattern) {
  return [...new Set([...text.matchAll(pattern)].map(match => match[0]))];
}

function partSymbols(text, inTextOrder = false) {
  const backticked = [...text.matchAll(BACKTICKED)]
    .filter(match => /^[A-Za-z_$][\w$-]*$/.test(match[1].trim()));
  const matches = [...backticked, ...text.matchAll(SNAKE_TOKEN), ...text.matchAll(CAMEL_TOKEN)];
  if (inTextOrder) matches.sort((a, b) => a.index - b.index);
  const symbols = matches.map(match => (match[1] ?? match[0]).trim())
    .filter(symbol => !SYMBOL_STOPWORDS.has(symbol));
  return [...new Set(symbols)];
}

function partKind(text) {
  if (/^(?:(?:add|write|create|include|extend|update|cover with)\s+)?(?:(?:a|the)\s+)?(?:(?:regression|unit|integration|browser|end-to-end)\s+)?(?:tests?\b|test coverage\b|regression coverage\b)/i.test(text) ||
      /\bunit coverage\b/i.test(text)) return 'test';
  if (/\bmigration\b/i.test(text) && /\bnew\b/i.test(text)) return 'migration';
  return 'source';
}

/**
 * The numbered bounded parts a goal declares. Anchored on the goal's
 * "FIX (bounded):" section when present (the authored format); without
 * that anchor, a fallback run of >= 2 numbered items is used only when
 * a fix-directive header (never a diagnostic header) introduces it.
 * Wrapped continuation lines are folded into their item; a new
 * ALL-CAPS section header (HARD CONSTRAINTS:, ACCEPTANCE:) ends the
 * list. Diagnostic suffixes appended to a retry goal are not part of
 * the owner's instructions and are cut first.
 */
export function extractGoalParts(task) {
  if (typeof task !== 'string' || !task.length) return [];
  const goalText = task.split('\nPrevious repair diagnostic evidence')[0];
  const lines = goalText.split('\n');
  const anchor = lines.findIndex(line => /FIX\s*\(bounded\)/i.test(line));
  const collect = (from) => {
    const items = [];
    let current = null;
    for (let i = from; i < lines.length; i += 1) {
      const line = lines[i];
      const numbered = line.match(NUMBERED_ITEM);
      if (numbered) {
        current = {number: Number(numbered[1]), text: numbered[2].trim()};
        items.push(current);
        continue;
      }
      if (!current) continue;
      if (SECTION_HEADER.test(line)) break;
      if (!line.trim()) continue;
      current.text += ' ' + line.trim();
    }
    return items;
  };
  let items = anchor >= 0 ? collect(anchor + 1) : [];
  if (!items.length) {
    // Fallback: the run with the most numbered ITEMS (continuation and
    // prose lines do not count), accepted only when it holds >= 2 items
    // AND a fix-directive header introduces it. The header must be a
    // header line (ends in ':') carrying a directive word and must NOT
    // be a diagnostic header (findings/observations/errors/...) — a
    // numbered DIAGNOSTIC list in an auto-generated goal must never
    // bind the completion gate, even when its prose mentions "repair".
    const runs = [];
    let run = null;
    lines.forEach((line, i) => {
      if (NUMBERED_ITEM.test(line)) {
        if (!run) run = {start: i, itemCount: 0, lines: []};
        run.itemCount += 1;
        run.lines.push(line);
        return;
      }
      if (run && line.trim() && !SECTION_HEADER.test(line)) { run.lines.push(line); return; }
      if (run) runs.push(run);
      run = null;
    });
    if (run) runs.push(run);
    const directiveHeader = (line) => /:\s*$/.test(line)
      && /FIX|REPAIR|REQUIRED|CHANGES/i.test(line)
      && !/FINDINGS?|OBSERV|DIAGNOST|ERRORS?|FAILURES?|ISSUES?|PROBLEMS?|RESULTS?|HISTORY/i.test(line);
    // A short introduction may separate a directive from its list. Never
    // cross another numbered run or a section heading when looking back.
    const introducedByDirective = (start) => {
      let prose = 0;
      for (let i = start - 1; i >= 0; i -= 1) {
        const line = lines[i].trim();
        if (!line) continue;
        if (directiveHeader(line)) return true;
        if (NUMBERED_ITEM.test(line) || SECTION_HEADER.test(line) ||
          /^[A-Za-z][A-Za-z0-9 ,&'()/-]{0,80}:/.test(line) || /:\s*$/.test(line)) return false;
        if (++prose > 3) return false;
      }
      return false;
    };
    const best = runs.filter(run => run.start > 0 && run.itemCount >= 2 &&
      introducedByDirective(run.start))
      .reduce((a, b) => (!a || b.itemCount > a.itemCount ? b : a), null);
    if (best) {
      let current = null;
      for (const line of best.lines) {
        const numbered = line.match(NUMBERED_ITEM);
        if (numbered) { current = {number: Number(numbered[1]), text: numbered[2].trim()}; items.push(current); }
        else if (current && line.trim()) current.text += ' ' + line.trim();
      }
    }
  }
  return items.slice(0, MAX_PARTS).map((item) => {
    const text = item.text.slice(0, 2000);
    const paths = uniqueMatches(text, PATH_TOKEN);
    let kind = partKind(text);
    // A declared migration step that names no source file is a migration
    // part even when it omits the word "new": leaving it a prose source
    // part drops it from the gate entirely (the filter below removes
    // path-less source parts), so a declared part of the owner's ask
    // would never be accounted for at completion.
    if (kind === 'source' && !paths.length && /\bmigration\b/i.test(text)) kind = 'migration';
    const symbols = partSymbols(text);
    // The migration subject is normally named before the part's colon.
    // When it is not, fall back to the first symbol the part names at
    // all: a migration part with no subject symbol is addressed by ANY
    // migration create, including a wholly unrelated one.
    const migrationSubject = kind === 'migration' ? partSymbols(text, true).slice(0, 1) : [];
    return {
      number: item.number,
      kind,
      paths,
      symbols,
      primarySymbols: kind === 'migration'
        ? migrationSubject
        : symbols.filter(symbol => /[A-Z]/.test(symbol)),
      summary: text.length > 140 ? text.slice(0, 140).trimEnd() + '…' : text,
      text,
    };
  }).filter(part =>
    // A part binds only when it names a checkable artifact: a migration
    // or test kind, or at least one concrete file path. A prose step
    // with no named artifact cannot be verified as addressed, so it
    // never gates a repair.
    part.kind !== 'source' || part.paths.length > 0)
    .map((part, index) => ({...part, index}));
}

/**
 * Whether one successful write addresses a part. `write` is
 * {type: 'create'|'replace', path, text} where text is the created
 * content or the replacement text. Only the artifact the part names
 * counts; a source part additionally requires the write to carry one of
 * the part's named symbols when the part names any, so an unrelated
 * edit to the same file cannot silently satisfy it. A test part
 * requires the new test to actually reference a subject the goal's
 * other parts name (a symbol or a file basename) when they name any —
 * an unrelated new test cannot satisfy it either.
 */
export function goalPartAddressedByWrite(part, write, allParts = []) {
  if (!part || !write || typeof write.path !== 'string') return false;
  const text = typeof write.text === 'string' ? write.text : '';
  const contains = token => text.split(/[^A-Za-z0-9_$.-]+/).some(word => word === token) || text.includes('/'+token+'.');
  if (part.kind === 'migration') {
    // SQL schema qualification separates identifiers with a dot; quoted
    // identifiers are indivisible. Do not credit a longer identifier.
    const identifiers = text.match(/"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*/g) ?? [];
    const containsSqlIdentifier = token => identifiers.some(identifier =>
      identifier === token || identifier === '"' + token + '"');
    return write.type === 'create' && /^supabase\/migrations\/[^/]+\.sql$/.test(write.path) &&
      (!part.primarySymbols?.length || part.primarySymbols.some(containsSqlIdentifier));
  }
  if (part.kind === 'test') {
    if (write.type !== 'create' || !isRegressionTestPath(write.path)) return false;
    const subjects = (allParts ?? [])
      .filter(other => other.index !== part.index)
      .flatMap(other => [...(other.primarySymbols?.length ? other.primarySymbols : other.symbols),
        ...other.paths.map(path => path.split('/').pop().replace(/\.[^.]+$/, ''))])
      .filter(token => typeof token === 'string' && token.length >= 4);
    if (!subjects.length) return true;
    return subjects.some(contains);
  }
  if (!part.paths.includes(write.path)) return false;
  if (!part.symbols.length) return true;
  return (part.primarySymbols?.length ? part.primarySymbols : part.symbols).some(contains);
}

/** The new addressed-index set after one successful write (pure).
 * `addressed` may be an array or a Set of part indexes. */
export function addressedGoalPartsAfterWrite(parts, addressed, write) {
  const next = new Set(addressed != null && typeof addressed[Symbol.iterator] === 'function' ? addressed : []);
  for (const part of parts ?? []) {
    if (!next.has(part.index) && goalPartAddressedByWrite(part, write, parts)) next.add(part.index);
  }
  return next;
}

/** Declared parts no successful write has addressed yet. */
export function missingGoalParts(parts, addressed) {
  const done = new Set(addressed != null && typeof addressed[Symbol.iterator] === 'function' ? addressed : []);
  return (parts ?? []).filter(part => !done.has(part.index));
}

/** The owner task already contains the descriptions. Refer to its numbers
 * in the immutable prompt, and remember the last incomplete request so a
 * repeated completion cannot consume the entire planner budget. */
export function outstandingGoalTurn(parts, addressed, lastIncomplete, writes, maximumWrites) {
  const numbers = missingGoalParts(parts, addressed).map(part => part.number);
  const signature = numbers.join(',');
  return {numbers, signature, mayCorrect: numbers.length > 0 && signature !== lastIncomplete && writes < maximumWrites};
}

/**
 * The outstanding-parts directive injected into the planner prompt and
 * appended to refusal observations. Empty when the goal declares no
 * parts or every part is addressed.
 */
export function goalPartsDirective(parts, addressed) {
  const missing = missingGoalParts(parts, addressed);
  if (!missing.length) return '';
  const list = missing.map(part => `${part.number}. ${part.summary}`).join(' ');
  return 'GOAL PARTS STILL UNADDRESSED: ' + list +
    ' Direct the next write at an unaddressed part: a migration part is a create under supabase/migrations/, ' +
    'a source part is an edit to its named file carrying its named symbol, a test part is a new regression test under tests/.';
}
