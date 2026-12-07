import type { ChatMessage } from './types';
import { aiChat } from './ai-service';
import { ElevateProvider } from './providers/elevate';
import { PARIS_SYSTEM_IDENTITY } from './paris-identity';

export type ElevateCouncilProvider = 'openai' | 'anthropic' | 'gemini' | 'groq';

export interface ElevateCouncilContribution {
  provider: ElevateCouncilProvider;
  role: string;
  model: string;
  content: string;
}

export interface ElevateCouncilResult {
  content: string;
  provider: string;
  model: string;
  contributors: ElevateCouncilProvider[];
  contributions: ElevateCouncilContribution[];
  degraded: boolean;
}

/**
 * Compatibility status for the former multi-model council UI.
 *
 * The configured owned endpoint is eligible. Actual participation comes from
 * a result receipt. Preserve the four vendor keys for older clients.
 */
export function getElevateCouncilAvailability(): Record<ElevateCouncilProvider | 'elevate', boolean> {
  return {
    elevate: new ElevateProvider().isAvailable(),
    openai: false,
    anthropic: false,
    gemini: false,
    groq: false,
  };
}

/**
 * The council is now a reasoning mode on the single AI authority. It performs
 * architecture, risk, implementation, and verification checks in one request
 * instead of asking several providers for duplicate answers and synthesizing
 * them through another model.
 */
export async function runElevateCouncil(options: {
  messages: ChatMessage[];
  systemPrompt: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}): Promise<ElevateCouncilResult> {
  const result = await aiChat({
    providerPolicy: 'owned-only',
    signal: options.signal,
    messages: [
      {
        role: 'system',
        content: [
          PARIS_SYSTEM_IDENTITY,
          options.systemPrompt,
          '',
          'Act as Elevate\'s production review authority.',
          'Internally check implementation compatibility, architecture and security risks, system interactions, operational dependencies, and verification requirements.',
          'Return one concise evidence-bound answer. Resolve tradeoffs explicitly.',
          'Never invent successful tests, deployments, credentials, repository changes, or live-state observations.',
          'Do not reveal private chain-of-thought.',
        ].join('\n'),
      },
      ...options.messages,
    ],
    temperature: options.temperature ?? 0.2,
    maxTokens: Math.min(Math.max(options.maxTokens ?? 1800, 512), 4096),
  });

  if (result.provider !== 'elevate' || !result.model?.trim() || !result.content?.trim()) {
    throw new Error('The Council did not receive an Elevate-owned completion.');
  }
  return {
    content: result.content,
    provider: result.provider,
    model: result.model,
    contributors: [],
    contributions: [],
    degraded: false,
  };
}
