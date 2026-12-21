/**
 * Shared step-narration text builders for guided simulations.
 *
 * Pure helpers: the narration is assembled ONLY from the title and step
 * text the caller supplies, plus a small set of fixed, generic teaching
 * connectives defined in this file. No subject content is invented here —
 * if a step carries no title/prompt/instruction, nothing is narrated for
 * that part of the step.
 */

export interface GuidedNarrationStep {
  title?: string;
  prompt?: string;
  instruction?: string;
}

export interface GuidedNarrationInput {
  title: string;
  steps: GuidedNarrationStep[];
  guideName?: string;
}

export interface StepNarrationInput extends GuidedNarrationInput {
  currentIndex: number;
}

const DEFAULT_GUIDE_NAME = 'PARIS';

/** Fixed generic connectives. These are the only non-input sentences. */
const NON_FINAL_CLOSING = 'Take your time with this step — the next step builds on it.';
const FINAL_CLOSING = 'Take your time with this step.';
const DEMONSTRATION_OPENING = 'Watch how this is done.';
const DEMONSTRATION_HANDOFF = 'Now it is your turn.';

function clean(value: string | undefined): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

/** Return the text with exactly one terminal sentence punctuation mark. */
function sentence(value: string): string {
  const text = clean(value);
  if (!text) return '';
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/**
 * The speakable body of one step: its title, then its prompt (falling back
 * to its instruction, or both when they carry different text). Every part
 * comes verbatim from the step itself.
 */
function stepBody(step: GuidedNarrationStep): string {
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
 * Narration for the CURRENT step only.
 *
 * Step 0 opens with a short lead-in naming the guide and the activity
 * title. Every step is introduced as "Step N of M" followed by that
 * step's own title and prompt/instruction, and closes with a generic
 * teaching connective. Returns '' when there are no steps or the index
 * is out of range.
 */
export function buildStepNarration(input: StepNarrationInput): string {
  const steps = Array.isArray(input.steps) ? input.steps : [];
  const { currentIndex } = input;
  if (
    steps.length === 0 ||
    !Number.isInteger(currentIndex) ||
    currentIndex < 0 ||
    currentIndex >= steps.length
  ) {
    return '';
  }

  const guideName = clean(input.guideName) || DEFAULT_GUIDE_NAME;
  const title = clean(input.title);
  const step = steps[currentIndex];
  const body = stepBody(step);
  const parts: string[] = [];

  if (currentIndex === 0) {
    parts.push(
      title
        ? `I'm ${guideName}. Let's work through ${title} together.`
        : `I'm ${guideName}. Let's work through this together.`,
    );
  }

  const heading = `Step ${currentIndex + 1} of ${steps.length}`;
  parts.push(body ? `${heading}: ${body}` : `${heading}.`);
  parts.push(currentIndex < steps.length - 1 ? NON_FINAL_CLOSING : FINAL_CLOSING);
  return parts.join(' ');
}

/**
 * A listen-first demonstration narration covering ALL steps in order,
 * ending with the hand-off to the learner. Returns '' when there are
 * no steps.
 */
export function buildDemonstrationNarration(input: GuidedNarrationInput): string {
  const steps = Array.isArray(input.steps) ? input.steps : [];
  if (steps.length === 0) return '';

  const title = clean(input.title);
  const parts: string[] = [DEMONSTRATION_OPENING];
  if (title) parts.push(sentence(title));
  steps.forEach((step, index) => {
    const body = stepBody(step);
    parts.push(body ? `Step ${index + 1}: ${body}` : `Step ${index + 1}.`);
  });
  parts.push(DEMONSTRATION_HANDOFF);
  return parts.join(' ');
}
