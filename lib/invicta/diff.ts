/**
 * Unified-diff machinery for Invicta's per-hunk review (gap
 * build-out, Dec 27, 2026).
 *
 * Pure and strict: parse a per-file patch (the form GitHub's compare
 * API returns) into hunks, and apply a SELECTED subset of those hunks
 * to the base content to produce the file the customer actually
 * approved. Application verifies every context and removed line
 * against the base at its expected position and throws
 * DIFF_APPLY_MISMATCH on any disagreement — a hunk set is applied
 * exactly, or not at all; nothing is ever approximated.
 *
 * The diff itself is never stored by the platform: it is derived at
 * view time from the two commits the delivery record names (the
 * executor's contract — customer source is never persisted in
 * Elevate storage — stays intact), and this module only transforms
 * text in memory.
 */

export interface DiffHunkLine {
  kind: 'context' | 'add' | 'remove' | 'marker';
  /** The line's text without its leading diff character. */
  text: string;
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffHunkLine[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseUnifiedPatch(patch: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | null = null;
  for (const rawLine of patch.split('\n')) {
    const headerMatch = HUNK_HEADER.exec(rawLine);
    if (headerMatch) {
      current = {
        index: hunks.length,
        header: rawLine,
        oldStart: Number(headerMatch[1]),
        oldCount: headerMatch[2] === undefined ? 1 : Number(headerMatch[2]),
        newStart: Number(headerMatch[3]),
        newCount: headerMatch[4] === undefined ? 1 : Number(headerMatch[4]),
        lines: [],
      };
      hunks.push(current);
      continue;
    }
    if (!current) continue; // file headers / preamble before the first hunk
    const marker = rawLine.charAt(0);
    if (marker === ' ') current.lines.push({ kind: 'context', text: rawLine.slice(1) });
    else if (marker === '+') current.lines.push({ kind: 'add', text: rawLine.slice(1) });
    else if (marker === '-') current.lines.push({ kind: 'remove', text: rawLine.slice(1) });
    else if (marker === '\\') current.lines.push({ kind: 'marker', text: rawLine.slice(1) });
    // Anything else (a trailing empty line from the final newline) is
    // not part of the hunk body.
  }
  return hunks;
}

function applyMismatch(): never {
  throw new Error('DIFF_APPLY_MISMATCH');
}

/**
 * Produce the content that results from keeping only the hunks whose
 * indexes are in `kept` (a hunk not in the set is rejected: its added
 * lines are dropped and its removed lines stay). Strict: context and
 * removed lines must match the base exactly at their expected
 * positions, and each hunk must consume exactly the line counts its
 * header declares.
 */
export function applySelectedHunks(
  base: string,
  hunks: DiffHunk[],
  kept: ReadonlySet<number>,
): string {
  const baseEndsWithNewline = base.length === 0 || base.endsWith('\n');
  const baseLines = base === '' ? [] : base.replace(/\n$/, '').split('\n');
  const out: string[] = [];
  const outNoNewline = new Set<number>();
  let ptr = 0;

  for (const hunk of hunks) {
    const startIdx = hunk.oldStart === 0 ? 0 : hunk.oldStart - 1;
    if (startIdx < ptr) applyMismatch();
    while (ptr < startIdx) {
      out.push(baseLines[ptr]);
      ptr += 1;
    }
    const keep = kept.has(hunk.index);
    let oldSeen = 0;
    let newSeen = 0;
    let prevKind: DiffHunkLine['kind'] | null = null;
    for (const line of hunk.lines) {
      if (line.kind === 'context') {
        if (baseLines[ptr] !== line.text) applyMismatch();
        out.push(baseLines[ptr]);
        ptr += 1;
        oldSeen += 1;
        newSeen += 1;
      } else if (line.kind === 'remove') {
        if (baseLines[ptr] !== line.text) applyMismatch();
        if (!keep) out.push(baseLines[ptr]);
        ptr += 1;
        oldSeen += 1;
      } else if (line.kind === 'add') {
        if (keep) out.push(line.text);
        newSeen += 1;
      } else {
        // "\ No newline at end of file" — it describes the line before
        // it. When that line is in the output (an added or context
        // line of a kept hunk, or a removed line of a rejected hunk),
        // the output line carries the missing newline.
        const previousInOutput =
          prevKind === 'add' || prevKind === 'context' ? keep : prevKind === 'remove' ? !keep : false;
        if (previousInOutput && out.length > 0) outNoNewline.add(out.length - 1);
      }
      if (line.kind !== 'marker') prevKind = line.kind;
    }
    if (oldSeen !== hunk.oldCount) applyMismatch();
    if (keep && newSeen !== hunk.newCount) applyMismatch();
  }
  while (ptr < baseLines.length) {
    out.push(baseLines[ptr]);
    ptr += 1;
  }
  if (out.length === 0) return '';
  let result = out.join('\n');
  if (!outNoNewline.has(out.length - 1) && baseEndsWithNewline) result += '\n';
  return result;
}
