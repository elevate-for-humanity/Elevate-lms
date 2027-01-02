/**
 * Job narration — the crew talking through its work, in the
 * customer's own feed (owner defect, Dec 31, 2026: "why don't our
 * agents talk through everything and check its own work?").
 *
 * The executors always self-checked: the correction loop judged
 * every planning turn against the delivery gates, the plan was
 * read back from the record before it counted, and every staged
 * file was verified by readback before the job could settle. All
 * of it happened invisibly — the run's event ledger held plan
 * lifecycle events and one technically-worded correction-turn
 * record, so the customer's feed read as a status board and the
 * verification might as well not have happened.
 *
 * This module is the telling, and it is deliberately only the
 * telling: every builder here takes the real output of a step or
 * a check that actually ran (the accepted plan's file list, the
 * checkpoint readback that just matched, the turn's named
 * defects, the staged files' real contents) and words it in
 * plain customer language. An executor emits an event only at
 * the point the work it describes has actually happened — a
 * check a lane does not run (the general lane runs no rendered-
 * page gate at publish; neither lane runs a typecheck, a build
 * or a log check on static deliveries) emits nothing, so the
 * feed never claims a check that did not occur.
 *
 * Both customer executors (platform + general) emit through the
 * one seam their stores wire to the run's event ledger
 * (studio_run_events), and both feed consumers — the Studio's
 * live view and the anonymous demo panel — render that same
 * ledger, so one implementation serves both surfaces.
 */

export type JobNarrationEvent = {
  eventType: string;
  level: 'info' | 'warning';
  message: string;
  payload: Record<string, unknown>;
};

const narrationPayload = (kind: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  narration: true,
  kind,
  ...extra,
});

const plural = (count: number, one: string, many: string): string =>
  count === 1 ? `1 ${one}` : `${count} ${many}`;

/** A bounded file list for a feed line: the first few paths,
 * then the count of the rest. */
export function fileListWords(paths: string[], cap = 6): string {
  if (paths.length <= cap) return paths.join(', ');
  return `${paths.slice(0, cap).join(', ')} and ${paths.length - cap} more`;
}

/** The plan, as the customer hears it: what will be built,
 * and where it will live. Emitted when the plan is durable. */
export function planNarration(files: string[], where: string): JobNarrationEvent {
  return {
    eventType: 'invicta.job.plan',
    level: 'info',
    message: `PARIS set the plan: ${plural(files.length, 'file', 'files')} to build in ${where} — ${fileListWords(files)}.`,
    payload: narrationPayload('plan', { files }),
  };
}

/** The build itself, emitted at the moment the files exist. */
export function filesBuiltNarration(files: string[], where: string): JobNarrationEvent {
  return {
    eventType: 'invicta.job.files_built',
    level: 'info',
    message: `PARIS built ${plural(files.length, 'file', 'files')} and placed them in ${where}: ${fileListWords(files)}.`,
    payload: narrationPayload('files_built', { files }),
  };
}

/** The plan readback check: the saved plan was loaded back from
 * the record and matched, field for field, against what was
 * written. Emitted only after that comparison passes. */
export function planReadbackNarration(fileCount: number): JobNarrationEvent {
  return {
    eventType: 'invicta.check.plan_readback',
    level: 'info',
    message: `ZORA read the plan back from the record to be sure it saved exactly as written — ${plural(fileCount, 'file', 'files')}, all matching.`,
    payload: narrationPayload('plan_readback', { files: fileCount }),
  };
}

/** The file verification: every staged file read back from
 * where it was delivered and matched against the plan's digest.
 * Emitted only after the last file matches. */
export function fileReadbackNarration(fileCount: number): JobNarrationEvent {
  return {
    eventType: 'invicta.check.file_readback',
    level: 'info',
    message: `ZORA read every file back and matched it against the plan — ${fileCount} of ${fileCount} files, exact.`,
    payload: narrationPayload('file_readback', { files: fileCount }),
  };
}

/** The rendered-page check (platform lane, page deliverables):
 * the finished page's content was assessed the way a visitor
 * would meet it — real visible content, and every local
 * reference resolving to a delivered file. Emitted only when
 * that gate actually ran and passed. */
export function pageCheckNarration(): JobNarrationEvent {
  return {
    eventType: 'invicta.check.page_renders',
    level: 'info',
    message: 'ZORA opened the finished page the way a visitor would — it shows real content, not a blank page, and everything it points to is in the delivery.',
    payload: narrationPayload('page_renders'),
  };
}

/**
 * One named defect, in customer words. The executors' defect
 * strings are written for the model (they carry the corrective
 * instruction after an em dash); the customer hears the finding,
 * not the instruction. Known shapes are translated; anything
 * else is carried by its finding clause alone.
 */
export function plainDefect(defect: string): string {
  const finding = defect.split(' — ')[0].trim();
  if (/^an answer was not valid JSON/i.test(finding)) {
    return 'one answer came back in a shape the crew could not use';
  }
  let m = /^its pages referenced files that were not delivered \((.+)\)$/.exec(finding);
  if (m) return `the page pointed at files that were not in the delivery (${m[1]})`;
  m = /^a declared picture could not be created \((.+)\)$/.exec(finding);
  if (m) return `a picture the page needs could not be created (${m[1]})`;
  m = /^the page would render blank \((.+)\)$/.exec(finding);
  if (m) return 'the page would have come out blank';
  m = /^the goal asks for a photo \("(.+)"\) but no delivered page shows one$/.exec(finding);
  if (m) return `the page is missing the photo you asked for ("${m[1]}")`;
  m = /^the phone number (.+) named in the goal does not appear as visible text in the delivered page$/.exec(finding);
  if (m) return `the phone number ${m[1]} from your goal is not showing on the page`;
  m = /^the address (.+) named in the goal does not appear in the delivered page$/.exec(finding);
  if (m) return `the address ${m[1]} from your goal is not showing on the page`;
  if (/^image creation failed for /.test(finding)) {
    return 'the photo the goal asks for could not be created';
  }
  return finding.charAt(0).toLowerCase() + finding.slice(1);
}

/**
 * The correction loop's turn, told plainly — the message both
 * stores record for the existing invicta.job.correction_turn
 * event (its payload is unchanged). A turn with defects is a
 * correction, named as one, with what was wrong in plain
 * sentences; a clean turn is the check passing, with whatever
 * the crew supplied on the customer's behalf (the cures) and
 * any stand-in pictures named on the record as before.
 */
export function correctionTurnMessage(
  record: {
    turn: number;
    defects: string[];
    cures?: string[];
    standInNotes?: string[];
  },
  maxTurns: number,
): string {
  if (record.defects.length) {
    const plain = record.defects.map(plainDefect);
    const named = plain.length === 1
      ? `one thing to fix — ${plain[0]}`
      : `${plain.length} things to fix — ${plain.join('; ')}`;
    return record.turn < maxTurns
      ? `Correction ${record.turn}: ZORA checked the work and found ${named}. PARIS is correcting it now.`
      : `Correction ${record.turn}: ZORA checked the work and found ${named}. That was the last correction this job allows.`;
  }
  let message = `ZORA checked the work — round ${record.turn} passed every check.`;
  if (record.cures?.length) {
    message += ` The crew also supplied what your goal asked for: ${record.cures.join(' ')}`;
  }
  if (record.standInNotes?.length) {
    message += ` ${record.standInNotes.join(' ')}`;
  }
  return message;
}

/**
 * Placeholder details in a finished delivery — the scan behind
 * the post-build clarifying question. The patterns are
 * deliberately conservative: only details that are unmistakably
 * stand-ins (a fictional-range phone number, an example-domain
 * email, filler text, an explicit to-fill-in marker) count, so
 * the question is asked only about details the page itself
 * shows as unfinished. Real customer details the goal supplied
 * never match: a real phone is not in the 555-01xx fictional
 * range, and a real address is not 123 Main Street.
 */
const PLACEHOLDER_RULES: Array<{ pattern: RegExp; need: string }> = [
  { pattern: /lorem ipsum/i, need: 'real words where filler text still stands' },
  { pattern: /example\.(com|org|net)\b/i, need: 'your real contact email address' },
  { pattern: /your[-_ ]?e-?mail/i, need: 'your real contact email address' },
  { pattern: /\(?\d{3}\)?[ .-]?555[ .-]?01\d{2}\b/, need: 'your real phone number' },
  { pattern: /\b555[ .-]01\d{2}\b/, need: 'your real phone number' },
  { pattern: /your (business|company|bakery|salon|shop|store|brand) name/i, need: 'the name that should appear on the page' },
  { pattern: /\[your [^\]]+\]/i, need: 'the name that should appear on the page' },
  { pattern: /123 main (street|st)\b/i, need: 'your real street address' },
  { pattern: /\[insert [^\]]+\]/i, need: 'the details still marked as blanks to fill in' },
  { pattern: /\bTODO:/, need: 'the details still marked as blanks to fill in' },
];

export function placeholderNeeds(files: Array<{ path: string; content: string }>): string[] {
  const needs: string[] = [];
  for (const file of files) {
    for (const rule of PLACEHOLDER_RULES) {
      if (rule.pattern.test(file.content) && !needs.includes(rule.need)) needs.push(rule.need);
    }
  }
  return needs;
}

/** The post-build clarifying question (Replit's pattern, adopted
 * Dec 31, 2026): the deliverable is already in front of the
 * customer; the job's closing entry names the details that are
 * still placeholders and asks for the real ones. */
export function needsDetailsNarration(needs: string[], deliverableWords: string): JobNarrationEvent {
  return {
    eventType: 'invicta.job.needs_details',
    level: 'info',
    message: `One thing I still need from you: ${deliverableWords}, but ${needs.length === 1 ? 'one detail is' : 'a few details are'} still a placeholder — ${needs.join('; ')}. Tell me the real ones and I will put them in; everything else is finished.`,
    payload: narrationPayload('needs_details', { needs }),
  };
}

/** The closing work-count line — the job's final summary entry,
 * Replit-style ("Ran 1 command, read 1 file, and used 10
 * tools"), built from the run ledger's own counts: files
 * delivered, check rounds and named checks recorded, and
 * corrections the loop actually made. */
export function closingSummaryNarration(counts: {
  filesDelivered: number;
  checksRun: number;
  correctionsMade: number;
}): JobNarrationEvent {
  const corrections = counts.correctionsMade === 0
    ? 'and needed no corrections along the way'
    : `and made ${plural(counts.correctionsMade, 'correction', 'corrections')} along the way`;
  return {
    eventType: 'invicta.job.summary',
    level: 'info',
    message: `Finished — the crew delivered ${plural(counts.filesDelivered, 'file', 'files')}, ran ${plural(counts.checksRun, 'check', 'checks')}, ${corrections}.`,
    payload: narrationPayload('summary', { ...counts }),
  };
}

/** The event types the closing summary counts as checks: every
 * correction-loop turn ran the delivery gates, and each named
 * check event is a check that ran and passed. Shared by both
 * stores so the count means the same thing in both lanes. */
export const NARRATION_CHECK_EVENT_TYPES = [
  'invicta.job.correction_turn',
  'invicta.check.plan_readback',
  'invicta.check.file_readback',
  'invicta.check.page_renders',
];
