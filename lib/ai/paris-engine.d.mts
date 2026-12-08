export const PARIS_ENGINE_ID: string;
export const PARIS_MEMORY_STORE: string;
export const PARIS_INFERENCE_CONFIG_ENV: string;
export const PARIS_SURFACES: readonly string[];

export type ParisEngineDescriptor = {
  engineId: string;
  identity: 'PARIS';
  surface: string;
  entryPoints: readonly string[];
  memoryStore: string;
  inferenceConfigEnv: string;
};

export function resolveParisEngine(surface: string): ParisEngineDescriptor;
export function resolveParisInferenceBackend(env?: Record<string, string | undefined>): string;

export type ParisMemoryScope = {
  tenantId: string;
  userId: string;
  conversationId: string;
  sessionId: string;
};

export function buildParisMemoryScope(input: {
  tenantId: string;
  userId: string;
  conversationId: string;
}): ParisMemoryScope;

export type ParisMemoryTurn = { role: 'user' | 'assistant'; content: string; surface?: string };

export type ParisMemoryStoreAdapter = {
  load(scope: ParisMemoryScope): Promise<unknown[]>;
  append(scope: ParisMemoryScope, turns: ParisMemoryTurn[]): Promise<void>;
};

export type ParisMemory = {
  remember(scope: ParisMemoryScope, surface: string, turns: readonly ParisMemoryTurn[]): Promise<number>;
  recall(scope: ParisMemoryScope, surface: string): Promise<ParisMemoryTurn[]>;
};

export function createParisMemory(store: ParisMemoryStoreAdapter): ParisMemory;
export function createInMemoryParisStore(): ParisMemoryStoreAdapter & { rows: unknown[] };
