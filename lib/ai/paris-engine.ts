import 'server-only';

import { aiChat } from '@/lib/ai/ai-service';
import { PARIS_SYSTEM_IDENTITY } from '@/lib/ai/paris-identity';
export { parisMemoryFor } from '@/lib/paris/conversation-memory';
import {
  buildParisMemoryScope,
  createParisMemory,
  resolveParisEngine,
  resolveParisInferenceBackend,
} from '@/lib/ai/paris-engine.mjs';

export {
  buildParisMemoryScope,
  createParisMemory,
  resolveParisEngine,
  resolveParisInferenceBackend,
};

/** The one engine descriptor for a Paris surface ('portal' | 'admissions' | 'devstudio-repair'). */
export function getParisEngine(surface: string) {
  return resolveParisEngine(surface);
}

/** The configured inference backend for this process (PARIS_INFERENCE_BACKEND). */
export function getParisInferenceBackend(env: NodeJS.ProcessEnv = process.env): string {
  return resolveParisInferenceBackend(env);
}

export type ParisMemoryScope = {
  tenantId: string;
  userId: string;
  conversationId: string;
  sessionId: string;
};

/**
 * The one Paris chat path. All Paris chat surfaces call this; it carries
 * the single PARIS identity and delegates inference to the configured
 * provider authority (see resolveParisInferenceBackend — the backend is
 * configuration, never a hard-coded provider in engine code).
 */
export async function parisChat(options: {
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[];
  systemPrompt?: string;
}): Promise<string> {
  const result = await aiChat({
    messages: [
      { role: 'system', content: options.systemPrompt || PARIS_SYSTEM_IDENTITY },
      ...options.messages,
    ],
  });
  if (!result.content?.trim()) throw new Error('PARIS_AI_EMPTY_RESPONSE');
  return result.content;
}
