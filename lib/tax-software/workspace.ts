/**
 * Tax workspace completion layer (2026-12-12).
 *
 * The guided interview, calculation, signature PIN and MeF XML export already
 * exist. This module adds the pieces that were missing around them:
 * interview-answer validation, a return/refund tracker with honest states,
 * and the completion-path disclosure. Electronic IRS submission is NOT
 * available through the workspace (no transmission provider is configured;
 * see lib/tax-software/transmission), so the tracker never claims an IRS
 * acceptance the system did not receive — post-preparation states are
 * recorded as taxpayer/preparer-reported events.
 */

export const IRS_WHERE_MY_REFUND_URL = 'https://www.irs.gov/refunds';
export const IRS_WHERE_TO_FILE_URL =
  'https://www.irs.gov/filing/where-to-file-paper-tax-returns-with-or-without-a-payment';
export const IRS_FORM_8879_URL = 'https://www.irs.gov/forms-pubs/about-form-8879';

export const COMPLETION_DISCLOSURE =
  'This workspace prepares your return. It does not submit it to the IRS. ' +
  'To finish, either print, sign and mail the packet yourself, or authorize ' +
  'a preparer to e-file for you with Form 8879. Your return is not filed ' +
  'until one of those steps is completed.';

/** Guided-interview questions. Keys are the persisted answer contract. */
export const INTERVIEW_QUESTIONS = [
  ['hasW2', 'Did you receive a W-2?'],
  ['hasSelfEmployment', 'Did you have business or self-employment income?'],
  ['hasInterest', 'Did you earn interest?'],
  ['hasDividends', 'Did you receive dividends?'],
  ['hasCapitalGains', 'Did you sell investments or other capital assets?'],
  ['hasRentalIncome', 'Did you have rental or pass-through income?'],
  ['itemizes', 'Do you plan to itemize deductions?'],
  ['hasDependentCare', 'Did you pay for dependent care?'],
  ['hasEducationExpenses', 'Did you pay education expenses?'],
  ['hasHsa', 'Did you have a health savings account?'],
] as const;

export type InterviewAnswerKey = (typeof INTERVIEW_QUESTIONS)[number][0];
export type InterviewAnswers = Partial<Record<InterviewAnswerKey, boolean>>;

const ANSWER_KEYS = new Set<string>(INTERVIEW_QUESTIONS.map(([key]) => key));

/**
 * Validate persisted interview answers: only known questions, only booleans.
 * Returns the cleaned answers or an error message. Unknown keys are rejected
 * rather than silently stored, so a malformed client cannot poison the
 * return record that later drives forms, pricing and calculation triggers.
 */
export function validateInterviewAnswers(
  input: unknown,
): { answers: InterviewAnswers } | { error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'Interview answers are required.' };
  }
  const answers: InterviewAnswers = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (!ANSWER_KEYS.has(key)) return { error: `Unknown interview question: ${key}` };
    if (typeof value !== 'boolean') {
      return { error: `Interview answer "${key}" must be yes or no.` };
    }
    answers[key as InterviewAnswerKey] = value;
  }
  return { answers };
}

/** Share of interview questions answered (yes or no), for the progress bar. */
export function interviewProgress(answers: InterviewAnswers): {
  answered: number;
  total: number;
  percent: number;
} {
  const total = INTERVIEW_QUESTIONS.length;
  const answered = INTERVIEW_QUESTIONS.filter(
    ([key]) => typeof answers[key] === 'boolean',
  ).length;
  return { answered, total, percent: Math.round((answered / total) * 100) };
}

/**
 * Tracker lifecycle. `reportedBy` keeps the record honest: states the
 * workspace itself proves (calculated, signed, packet generated) are
 * system-recorded; anything after the return leaves the workspace
 * (mailed, preparer filed, refund received) is reported by the taxpayer
 * or preparer and is never presented as IRS-verified.
 */
export const TRACKER_STATES = [
  'in_progress',
  'calculated',
  'signed',
  'packet_ready',
  'mailed_to_irs',
  'preparer_handoff_requested',
  'preparer_filed',
  'refund_received',
  'amount_paid',
] as const;

export type TrackerState = (typeof TRACKER_STATES)[number];

export const TRACKER_STATE_LABELS: Record<TrackerState, string> = {
  in_progress: 'In progress — finish your interview and forms',
  calculated: 'Calculated — review your full return',
  signed: 'Signed — choose how to file',
  packet_ready: 'Print/sign/mail packet downloaded',
  mailed_to_irs: 'Mailed to the IRS (reported by you)',
  preparer_handoff_requested: 'Preparer e-file handoff requested (Form 8879)',
  preparer_filed: 'Filed by your preparer (reported)',
  refund_received: 'Refund received (reported by you)',
  amount_paid: 'Amount owed paid (reported by you)',
};

/** Allowed forward transitions. Editing a calculated/signed return sends it
 * back through calculate -> review -> sign, so those regressions are allowed
 * from the system side only (see SYSTEM_TRACKER_TRANSITIONS). */
export const TRACKER_TRANSITIONS: Record<TrackerState, TrackerState[]> = {
  in_progress: ['calculated'],
  calculated: ['signed', 'packet_ready'],
  signed: ['packet_ready', 'preparer_handoff_requested'],
  packet_ready: ['mailed_to_irs', 'preparer_handoff_requested'],
  mailed_to_irs: ['refund_received', 'amount_paid'],
  preparer_handoff_requested: ['preparer_filed', 'packet_ready'],
  preparer_filed: ['refund_received', 'amount_paid'],
  refund_received: [],
  amount_paid: [],
};

/** States only the workspace itself may set (never via the tracker POST). */
export const SYSTEM_TRACKER_STATES: TrackerState[] = ['in_progress', 'calculated', 'signed'];

export function isTrackerState(value: unknown): value is TrackerState {
  return typeof value === 'string' && (TRACKER_STATES as readonly string[]).includes(value);
}

export function canTransitionTracker(from: TrackerState, to: TrackerState): boolean {
  return TRACKER_TRANSITIONS[from].includes(to);
}

/**
 * Derive the tracker state for returns created before the tracker existed,
 * from what the workspace already proved: a saved calculation and a saved
 * signature authorization.
 */
export function deriveTrackerState(returnJson: Record<string, unknown> | null | undefined): TrackerState {
  const tracker = returnJson?.tracker as { state?: unknown } | undefined;
  if (isTrackerState(tracker?.state)) return tracker.state;
  if (returnJson?.privateProfileComplete === true) return 'signed';
  if (returnJson?.calculation) return 'calculated';
  return 'in_progress';
}

export type TrackerRecord = {
  state: TrackerState;
  updatedAt: string;
  history: { state: TrackerState; at: string; source: 'system' | 'taxpayer' | 'preparer' }[];
};

/** Merge a tracker transition into return_json without dropping other keys. */
export function withTrackerState(
  returnJson: Record<string, unknown> | null | undefined,
  state: TrackerState,
  source: 'system' | 'taxpayer' | 'preparer',
  at = new Date().toISOString(),
): Record<string, unknown> {
  const base = { ...(returnJson ?? {}) };
  const previous = base.tracker as TrackerRecord | undefined;
  const history = Array.isArray(previous?.history) ? previous.history : [];
  base.tracker = {
    state,
    updatedAt: at,
    history: [...history, { state, at, source }],
  } satisfies TrackerRecord;
  return base;
}
