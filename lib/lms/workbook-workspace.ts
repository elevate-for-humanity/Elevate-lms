/**
 * lib/lms/workbook-workspace.ts
 *
 * Pure helpers for the guided-practice step workspace. The workspace is
 * serialized into the EXISTING practice field string (the frozen
 * digital_workbook_responses.answers contract — keys notes / practice1 /
 * practice2 / practice3 / nextGoal / selfCheck, saved through the
 * save_digital_workbook_section RPC with optimistic versioning). No new
 * field, key, or store is introduced, and no saved answer is ever rewritten
 * unless the student edits it (the editor only saves on edit).
 *
 * Serialized format (canonical form, produced by joinWorkSteps):
 *
 *   [leading text]                      <- optional, only when non-blank
 *   <blank line>
 *   Step 1: <label>
 *   <entry text for step 1>
 *   <blank line>
 *   Step 2: <label>
 *   <entry text for step 2>
 *   ...
 *
 * Blocks are joined by exactly one blank line ("\n\n"). A step block is the
 * header line WORK_STEP_HEADER(n, label) followed by the entry text on the
 * next line; an empty entry is the header line alone.
 *
 * Leading entry convention: splitWorkSteps returns entries[0] as the
 * LEADING entry — any text that appeared before the first step header —
 * and entries[1..n] as the per-step entries for stepLabels[0..n-1].
 * joinWorkSteps accepts the same shape (and also accepts a bare per-step
 * array of exactly stepLabels.length entries, treated as leading = '').
 * This keeps the round-trip lossless: for canonical steps-mode text t,
 * joinWorkSteps(splitWorkSteps(t, labels).entries, labels) === t, and for
 * any entries x, splitWorkSteps(joinWorkSteps(x, labels), labels) returns
 * x (modulo the all-blank case, which serializes to '').
 *
 * Escaping: a line inside an entry that itself looks like a step header
 * (matches /^\\*Step \d+: /) would be mistaken for a real header on the
 * next parse, shifting the step boundaries. joinWorkSteps therefore
 * escapes every such line by prefixing one backslash, and splitWorkSteps
 * removes exactly one leading backslash from lines matching
 * /^\\+Step \d+: /. Real headers are never escaped (they are emitted by
 * joinWorkSteps itself, outside entry text). Foreign (hand-written)
 * steps-mode text whose entries contain UNescaped header-like lines is
 * parsed at the first matching header line; its first re-serialization
 * escapes those lines inside the entries, so the string gains backslashes
 * but loses no content, and every round-trip after that is exact. Legacy text that was never
 * written by joinWorkSteps is only parsed in steps mode when EVERY
 * expected header is present as its own line, in order — anything else is
 * legacy and renders byte-identically in the single textarea, as before.
 */
import type { WorkbookTeachingChapter } from './workbook-teaching/types';

/** The exact step block header line: `Step ${n}: ${label}`. */
export const WORK_STEP_HEADER = (stepNumber: number, label: string): string =>
  `Step ${stepNumber}: ${label}`;

/** Generic, subject-free scaffold used when no authored steps exist. */
export const GENERIC_STEP_LABELS: string[] = [
  'Work the problem step by step',
  'Show each step of your work',
  'Check your result and explain it',
];

const HEADER_LIKE_LINE = /^\\*Step \d+: /;
const ESCAPED_HEADER_LIKE_LINE = /^\\+Step \d+: /;

function escapeEntry(text: string): string {
  if (!text) return text;
  return text
    .split('\n')
    .map((line) => (HEADER_LIKE_LINE.test(line) ? `\\${line}` : line))
    .join('\n');
}

function unescapeEntry(text: string): string {
  if (!text) return text;
  return text
    .split('\n')
    .map((line) => (ESCAPED_HEADER_LIKE_LINE.test(line) ? line.slice(1) : line))
    .join('\n');
}

export type SplitWorkSteps =
  | { mode: 'legacy' }
  | { mode: 'steps'; entries: string[] };

/**
 * Parse a saved practice answer against the expected step labels.
 * Returns { mode: 'legacy' } when the text contains NO complete set of
 * recognizable step headers for these labels (in order, each as its own
 * line) — existing student text must render exactly as it does today.
 * In steps mode, entries[0] is the leading entry (text before the first
 * header, '' when the text starts with the first header) and
 * entries[1..n] are the per-step entries.
 */
export function splitWorkSteps(saved: string, stepLabels: string[]): SplitWorkSteps {
  if (!saved || stepLabels.length === 0) return { mode: 'legacy' };
  const headers = stepLabels.map((label, index) => WORK_STEP_HEADER(index + 1, label));
  // Locate every expected header as a full line, in order. A partial or
  // out-of-order set is not steps mode: never reinterpret legacy text.
  const starts: number[] = [];
  let searchFrom = 0;
  for (const header of headers) {
    let found = -1;
    let candidate = saved.indexOf(header, searchFrom);
    while (candidate !== -1) {
      const atLineStart = candidate === 0 || saved[candidate - 1] === '\n';
      const after = candidate + header.length;
      const atLineEnd = after === saved.length || saved[after] === '\n';
      if (atLineStart && atLineEnd) {
        found = candidate;
        break;
      }
      candidate = saved.indexOf(header, candidate + 1);
    }
    if (found === -1) return { mode: 'legacy' };
    starts.push(found);
    searchFrom = found + header.length;
  }
  const rawLeading = saved.slice(0, starts[0]);
  const leading = rawLeading.endsWith('\n\n') ? rawLeading.slice(0, -2) : rawLeading;
  const entries: string[] = [unescapeEntry(leading)];
  for (let index = 0; index < headers.length; index++) {
    let contentStart = starts[index] + headers[index].length;
    if (saved[contentStart] === '\n') contentStart += 1;
    let contentEnd = index + 1 < headers.length ? starts[index + 1] : saved.length;
    if (index + 1 < headers.length && saved.slice(contentEnd - 2, contentEnd) === '\n\n') {
      contentEnd -= 2;
    }
    entries.push(unescapeEntry(saved.slice(contentStart, contentEnd)));
  }
  return { mode: 'steps', entries };
}

/**
 * Serialize workspace entries back into the practice field string.
 * `entries` follows the splitWorkSteps convention: entries[0] is the
 * leading entry and entries[1..n] are the per-step entries; a bare
 * per-step array (length === stepLabels.length) is also accepted and is
 * treated as leading = ''. When every entry is blank the result is '' —
 * an untouched workspace saves nothing new.
 */
export function joinWorkSteps(entries: string[], stepLabels: string[]): string {
  const hasLeading = entries.length > stepLabels.length;
  const leading = hasLeading ? entries[0] : '';
  const stepEntries = stepLabels.map((_, index) => entries[hasLeading ? index + 1 : index] ?? '');
  if (!leading.trim() && stepEntries.every((entry) => !entry.trim())) return '';
  const blocks = stepLabels.map((label, index) => {
    const entry = escapeEntry(stepEntries[index]);
    const header = WORK_STEP_HEADER(index + 1, label);
    return entry ? `${header}\n${entry}` : header;
  });
  const body = blocks.join('\n\n');
  const escapedLeading = escapeEntry(leading);
  return escapedLeading ? `${escapedLeading}\n\n${body}` : body;
}

/** The same convention split PromptText in DigitalWorkbook uses for display. */
const GUIDED_SPLIT = /\s+(?=Guided:|Independent:|Expected |Reviewer rubric:)/;

function guidedStepLabels(prompt: string): string[] {
  if (!prompt.includes('Guided:')) return [];
  const segments = prompt.split(GUIDED_SPLIT);
  const labels: string[] = [];
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (trimmed.startsWith('Guided:')) labels.push('Guided');
    else if (trimmed.startsWith('Independent:')) labels.push('Independent');
    else if (trimmed.startsWith('Reviewer rubric:')) labels.push('Reviewer rubric');
    else if (trimmed.startsWith('Expected ')) {
      // "Expected outcome: ..." / "Expected response — ..." style headings:
      // the label is the heading text before its first colon or full stop.
      const heading = trimmed.split(/[:.]/)[0].trim();
      if (heading) labels.push(heading.slice(0, 60));
    }
  }
  // One marker alone is prose, not a step structure.
  return labels.length >= 2 ? labels : [];
}

/**
 * Step labels for one practice field of a section, in priority order:
 * 1. the teaching chapter's `diagram` array (authored, ordered step labels);
 * 2. the prompt's own structure, when the prompt uses the 'Guided:'
 *    convention (split via the same convention PromptText uses);
 * 3. a generic 3-step scaffold. This is honest scaffolding only — it never
 *    invents subject content.
 *
 * `slideField` is the workbook answers key ('practice1' | 'practice2' |
 * 'practice3'); the prompt is section.prompts[practice index]. For any
 * other field the generic scaffold is returned.
 */
export function defaultStepLabels(
  section: { prompts: string[] },
  slideField: string,
  teachingChapter?: Pick<WorkbookTeachingChapter, 'diagram'> | null,
): string[] {
  const diagram = (teachingChapter?.diagram ?? [])
    .map((label) => (typeof label === 'string' ? label.trim() : ''))
    .filter(Boolean);
  if (diagram.length > 0) return diagram;
  const practiceIndex = /^practice([123])$/.exec(slideField)?.[1];
  const prompt = practiceIndex ? section.prompts[Number(practiceIndex) - 1] ?? '' : '';
  const guided = guidedStepLabels(prompt);
  if (guided.length > 0) return guided;
  return [...GENERIC_STEP_LABELS];
}
