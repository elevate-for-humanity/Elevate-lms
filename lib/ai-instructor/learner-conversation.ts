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

/** Instructional personas supply course-specific expertise within the same owned PARIS engine. */
export async function answerLearner(input: {
  teachingContext: string; messages: ChatMessage[]; maxTokens: number; signal: AbortSignal;
}): Promise<string> {
  const result = await aiChat({
    providerPolicy: 'owned-only',
    messages: [{ role: 'system', content: [PARIS_SYSTEM_IDENTITY,
      'Use the assigned teaching style and verified program facts. Preserve assessment integrity and never certify progress or reveal answer keys.',
      input.teachingContext].join('\n\n') }, ...input.messages],
    signal: input.signal, temperature: 0.7, maxTokens: input.maxTokens,
  });
  if (!result.content.trim()) throw new Error('Instructor response unavailable');
  return result.content.trim();
}
