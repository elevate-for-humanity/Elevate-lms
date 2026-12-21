/**
 * Guided-simulation framework — the reusable teaching layer for
 * step-structured activities (simulations, labs, 3D task players).
 *
 * Teaching standard: every guide must teach — explain, demonstrate, guide
 * the activity. For every step this module produces the teaching sequence
 * in a fixed order:
 *
 *   1. DEMONSTRATE — a listen/watch-first walkthrough of the step before
 *      the learner attempts it (modeled on HvacServiceCalls' guided
 *      demonstration mode and HvacTroubleshootingLab's guided mode).
 *   2. GUIDE — step-synced narration while the learner attempts the step
 *      (delegates to lib/lms/guided-narration.ts).
 *   3. FEEDBACK — the activity's own per-step correct/incorrect feedback,
 *      surfaced with its teaching explanation, never just right/wrong.
 *
 * Pure helpers, same content discipline as guided-narration.ts: narration
 * is assembled ONLY from the step text the caller supplies plus the fixed
 * generic connectives / action-mechanics lines defined in this file. No
 * subject content is invented here, and no answer keys are needed — a
 * demonstration explains how the action is performed and what to look
 * for, using the step's own prompt.
 */

import {
  buildStepNarration,
  type GuidedNarrationStep,
} from '@/lib/lms/guided-narration';

export interface GuidedSimStep extends GuidedNarrationStep {
  /** Stable step id (task/stage id from the owning activity). */
  id: string;
  /**
   * Action-kind key of the step (e.g. 'identify-part', 'attach-tool',
   * 'set-part-state', 'read-value'). Used only to pick the fixed generic
   * mechanics line for the demonstration; unknown kinds get none.
   */
  kind?: string;
  /** Authored demonstration text. Falls back to a narration built from the step itself. */
  demonstration?: string;
  /** Authored "why" explanation surfaced alongside feedback. */
  explanation?: string;
  /** Scene/part target the demonstration highlights, when the activity exposes one. */
  demoTargetId?: string;
}

export type GuidedSimPhase = 'demonstrate' | 'guide' | 'feedback';

/** The teaching sequence, in order, for every step. */
export const GUIDED_SIM_PHASE_ORDER: readonly GuidedSimPhase[] = [
  'demonstrate',
  'guide',
  'feedback',
];

export interface GuidedSimPlanEntry {
  phase: GuidedSimPhase;
  stepIndex: number;
  stepId: string;
  heading: string;
  /** Speakable/displayable teaching text for this phase ('' when none exists yet). */
  text: string;
  /** Authored explanation carried by the feedback phase (may be ''). */
  explanation?: string;
  /** Demonstration highlight target for this step, when one is known. */
  targetId?: string;
}

export interface GuidedSimInput {
  title: string;
  steps: GuidedSimStep[];
  guideName?: string;
}

export interface GuidedSimFeedback {
  kind: 'info' | 'success' | 'retry' | 'safety' | string;
  message: string;
}

export interface GuidedFeedbackView {
  heading: string;
  message: string;
  /** The "why" — the step's authored explanation, or '' when none was authored. */
  explanation: string;
}

const DEMONSTRATION_OPENING = 'Watch how this is done first.';
const DEMONSTRATION_HANDOFF = 'Now it is your turn — try this step.';

/**
 * Fixed generic mechanics lines: how each action kind is performed in the
 * activity UI. These describe the interaction, never the answer.
 */
const KIND_MECHANICS: Record<string, string> = {
  'identify-part':
    'In the demonstration, notice where each named part sits in the scene and what it connects to. When it is your turn, select the part in the scene, or use the part list beside it.',
  'attach-tool':
    'In the demonstration, the tool is connected to the part it reads or services. When it is your turn, first select the part in the scene, then choose the tool to attach.',
  'set-part-state':
    'In the demonstration, the part is moved to the state the step asks for. When it is your turn, first select the part in the scene, then choose its state.',
  'read-value':
    'In the demonstration, the reading is taken from the model readings shown with the scene. When it is your turn, read the value there and report it as shown.',
};

function clean(value: string | undefined): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function sentence(value: string): string {
  const text = clean(value);
  if (!text) return '';
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** The step's own speakable body: title, then prompt/instruction (verbatim). */
function stepBody(step: GuidedSimStep): string {
  const parts: string[] = [];
  const title = clean(step.title);
  const prompt = clean(step.prompt);
  const instruction = clean(step.instruction);
  if (title) parts.push(sentence(title));
  if (prompt) parts.push(sentence(prompt));
  if (instruction && instruction !== prompt) parts.push(sentence(instruction));
  return parts.join(' ');
}

/**
 * Demonstration text for ONE step: an opening, the step's own
 * title/prompt (or its authored demonstration text), the fixed mechanics
 * line for its action kind, and the hand-off to the learner. This is a
 * narrated walkthrough — it teaches how the step is performed without
 * revealing any answer key.
 */
export function buildStepDemonstration(step: GuidedSimStep | null | undefined): string {
  if (!step) return '';
  const parts: string[] = [DEMONSTRATION_OPENING];
  const authored = clean(step.demonstration);
  const body = authored || stepBody(step);
  if (body) parts.push(sentence(body));
  const mechanics = step.kind ? KIND_MECHANICS[step.kind] : undefined;
  if (mechanics && !authored) parts.push(mechanics);
  parts.push(DEMONSTRATION_HANDOFF);
  return parts.join(' ');
}

/**
 * Surface an activity's per-step feedback as teaching feedback: the
 * activity's own message (authored feedback in this codebase already
 * explains why) plus the step's authored explanation when one exists.
 */
export function buildGuidedFeedback(
  step: GuidedSimStep | null | undefined,
  feedback: GuidedSimFeedback | null | undefined,
): GuidedFeedbackView | null {
  if (!feedback || !clean(feedback.message)) return null;
  const heading =
    feedback.kind === 'safety'
      ? 'Safety stop — why this matters'
      : feedback.kind === 'retry'
        ? 'Not yet — here is why'
        : feedback.kind === 'success'
          ? 'Correct — here is why'
          : 'Guide feedback';
  return {
    heading,
    message: clean(feedback.message),
    explanation: clean(step?.explanation),
  };
}

/**
 * The full teaching plan for a step-structured activity: for each step,
 * in order, a demonstrate entry, a guide entry, and a feedback entry.
 * Feedback text is produced at attempt time via buildGuidedFeedback; the
 * plan's feedback entry carries the step's authored explanation slot so
 * consumers can render the sequence uniformly.
 */
export function buildGuidedSimulationPlan(input: GuidedSimInput): GuidedSimPlanEntry[] {
  const steps = Array.isArray(input.steps) ? input.steps : [];
  const entries: GuidedSimPlanEntry[] = [];
  steps.forEach((step, stepIndex) => {
    const label = clean(step.title) || `Step ${stepIndex + 1}`;
    entries.push({
      phase: 'demonstrate',
      stepIndex,
      stepId: step.id,
      heading: `Demonstration — ${label}`,
      text: buildStepDemonstration(step),
      ...(step.demoTargetId ? { targetId: step.demoTargetId } : {}),
    });
    entries.push({
      phase: 'guide',
      stepIndex,
      stepId: step.id,
      heading: `Your turn — ${label}`,
      text: buildStepNarration({
        title: input.title,
        steps,
        currentIndex: stepIndex,
        guideName: input.guideName,
      }),
    });
    entries.push({
      phase: 'feedback',
      stepIndex,
      stepId: step.id,
      heading: `Feedback — ${label}`,
      text: '',
      explanation: clean(step.explanation),
    });
  });
  return entries;
}
