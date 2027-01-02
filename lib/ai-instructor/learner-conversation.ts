import { aiChat } from '@/lib/ai/ai-service';
import { PARIS_SYSTEM_IDENTITY } from '@/lib/ai/paris-identity';
import type { ChatMessage } from '@/lib/ai/types';

export function learnerConversation(history: unknown): ChatMessage[] {
  if (!Array.isArray(history)) return [];
  return history.flatMap(turn => {
    if (turn?.role !== 'user' && turn?.role !== 'assistant') return [];
    if (typeof turn.content !== 'string' || !turn.content.trim()) return [];
    return [{ role: turn.role, content: turn.content.slice(0, 6000) }];
  }).slice(-20);
}

/**
 * Shared teaching method for every instructor surface built on this engine,
 * modeled on the HVAC Marcus prompt (hvac-instructor-prompt.ts): teach, do
 * not just answer or read back. Appended to every system prompt this engine
 * composes, so each surface inherits the same method.
 */
export const TEACHING_METHOD_INSTRUCTIONS = [
  'How you teach:',
  '- Explain each concept in plain language first, then connect it to the real task the learner will actually do.',
  '- When explaining a procedure or a calculation, work through one concrete example step by step before asking the learner to try.',
  '- Ask questions as you go to check understanding; do not just lecture.',
  '- When the learner is stuck or gets something wrong, correct them clearly, explain why, break the work into smaller steps, and walk through it with them step by step.',
  '- Keep the learner doing the work: guide and demonstrate, then let them attempt the next step themselves.',
  '- Use real numbers, real tools, and real situations from the learner\u2019s field instead of vague generalities, and end by checking what the learner can now explain or do on their own.',
].join('\n');

/** Assessment-integrity lines every instructor prompt from this engine carries. */
export const LEARNER_INTEGRITY_INSTRUCTIONS =
  'Use the assigned teaching style and verified program facts. Preserve assessment integrity and never certify progress or reveal answer keys.';

/**
 * Compose the system prompt for an instructor surface. Every prompt built by
 * this engine goes through here so the shared teaching method and the
 * integrity lines are always present together.
 */
export function buildLearnerSystemPrompt(teachingContext: string): string {
  return [
    PARIS_SYSTEM_IDENTITY,
    LEARNER_INTEGRITY_INSTRUCTIONS,
    TEACHING_METHOD_INSTRUCTIONS,
    teachingContext,
  ].join('\n\n');
}

/** Instructional personas supply course-specific expertise within the same owned PARIS engine. */
export async function answerLearner(input: {
  teachingContext: string; messages: ChatMessage[]; maxTokens: number; signal: AbortSignal;
  /** The learner asking, when the caller knows them — recorded as
   * the ledger actor of the underlying call (attribution only). */
  actorId?: string | null;
}): Promise<string> {
  const result = await aiChat({
    providerPolicy: 'owned-only',
    actorId: input.actorId ?? null,
    messages: [{ role: 'system', content: buildLearnerSystemPrompt(input.teachingContext) }, ...input.messages],
    signal: input.signal, temperature: 0.7, maxTokens: input.maxTokens,
  });
  if (!result.content.trim()) throw new Error('Instructor response unavailable');
  return result.content.trim();
}
