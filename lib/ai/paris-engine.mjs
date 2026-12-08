/**
 * PARIS — the single engine (Item 1, PARIS unification, Dec 7 2026).
 *
 * Before this module, "Paris" was three disconnected systems sharing a name:
 *   (a) the Dev Studio code-repair engineer (lib/devstudio/paris-*,
 *       lib/ai/runtime/code-repair.ts, paris_code_repairs ledger),
 *   (b) the admissions/interview Paris (lib/paris/admissions,
 *       paris_interview_threads/messages),
 *   (c) the general portal chat Paris (lib/ai/paris-ai.ts + ai-service).
 *
 * This module is the one code path every Paris surface resolves to:
 * one engine id, one identity, one server-side memory store
 * (`ai_conversation_memory`, the store PR #3161 gave the portal chat),
 * and one inference-backend configuration point. The repair engine keeps
 * its own proven gates (planner-target integrity, goal-parts completion,
 * certifyVerifiedRepair) — unification routes the repair surface THROUGH
 * this descriptor; it does not move or weaken those gates.
 *
 * Inference plug-in point (owner decision pending: Runpod GPU vs Groq):
 * the environment variable PARIS_INFERENCE_BACKEND selects the backend —
 * 'runpod' | 'groq' | 'provider-runtime'. Unset means 'provider-runtime',
 * which delegates to the existing configured provider authority
 * (AI_PROVIDER in lib/ai/ai-service.ts). No provider is hard-coded here
 * and this module imports no provider SDK.
 */

export const PARIS_ENGINE_ID = 'paris-single-engine-v1';
export const PARIS_MEMORY_STORE = 'ai_conversation_memory';
export const PARIS_INFERENCE_CONFIG_ENV = 'PARIS_INFERENCE_BACKEND';

export const PARIS_SURFACES = Object.freeze(['portal', 'admissions', 'devstudio-repair']);

const SURFACE_ENTRY_POINTS = Object.freeze({
  portal: Object.freeze({
    surface: 'portal',
    entryPoints: Object.freeze([
      'apps/lms/app/api/ai-chat/route.ts',
      'lib/ai/paris-ai.ts',
    ]),
  }),
  admissions: Object.freeze({
    surface: 'admissions',
    entryPoints: Object.freeze([
      'apps/marketing/app/api/paris/application-interview/route.ts',
      'lib/paris/admissions/interview-engine.ts',
    ]),
  }),
  'devstudio-repair': Object.freeze({
    surface: 'devstudio-repair',
    entryPoints: Object.freeze([
      'apps/admin/app/api/cron/paris-code-repair/route.ts',
      'lib/ai/runtime/code-repair.ts',
      'lib/devstudio/paris-code-engineer.ts',
    ]),
  }),
});

/** Resolve any Paris surface to the single engine descriptor. */
export function resolveParisEngine(surface) {
  if (!Object.hasOwn(SURFACE_ENTRY_POINTS, surface)) throw new Error(`UNKNOWN_PARIS_SURFACE:${String(surface)}`);
  const entry = SURFACE_ENTRY_POINTS[surface];
  return Object.freeze({
    engineId: PARIS_ENGINE_ID,
    identity: 'PARIS',
    surface: entry.surface,
    entryPoints: entry.entryPoints,
    memoryStore: PARIS_MEMORY_STORE,
    inferenceConfigEnv: PARIS_INFERENCE_CONFIG_ENV,
  });
}

const INFERENCE_BACKENDS = Object.freeze(['runpod', 'groq', 'provider-runtime']);

/**
 * The inference backend comes from configuration only. The owner's
 * Runpod-vs-Groq decision is made by setting PARIS_INFERENCE_BACKEND;
 * no code change is required to switch.
 */
export function resolveParisInferenceBackend(env = {}) {
  const raw = typeof env?.[PARIS_INFERENCE_CONFIG_ENV] === 'string'
    ? env[PARIS_INFERENCE_CONFIG_ENV].trim().toLowerCase()
    : '';
  if (!raw) return 'provider-runtime';
  if (!INFERENCE_BACKENDS.includes(raw)) {
    throw new Error(`PARIS_INFERENCE_BACKEND_INVALID:${raw}`);
  }
  return raw;
}

const SCOPE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function requireScopeId(label, value) {
  if (typeof value !== 'string' || !SCOPE_ID_PATTERN.test(value)) {
    throw new Error(`PARIS_MEMORY_SCOPE_INVALID:${label}`);
  }
  return value;
}

/**
 * One memory scope for every surface. The scope key is tenant + user +
 * conversation — deliberately NOT the surface: a fact told to Paris in
 * the portal is Paris's memory when the same user continues in
 * admissions. The surface is recorded on each turn for audit, never as
 * an isolation boundary. Tenant and user ARE isolation boundaries:
 * a different tenant or user produces a different session id and can
 * never read these rows (least-privilege on student data).
 */
export function buildParisMemoryScope({ tenantId, userId, conversationId } = {}) {
  requireScopeId('tenantId', tenantId);
  requireScopeId('userId', userId);
  requireScopeId('conversationId', conversationId);
  return Object.freeze({
    tenantId,
    userId,
    conversationId,
    sessionId: `paris:v2:${tenantId}:${userId}:${conversationId}`,
  });
}

function verifiedScope(scope) {
  const verified = buildParisMemoryScope(scope);
  if (scope.sessionId !== verified.sessionId) throw new Error('PARIS_MEMORY_SCOPE_INVALID:sessionId');
  return verified;
}

function normalizeTurns(turns) {
  return (Array.isArray(turns) ? turns : [])
    .filter((turn) => turn && typeof turn.content === 'string' && turn.content.trim().length > 0)
    .map((turn) => ({
      role: turn.role === 'user' ? 'user' : 'assistant',
      content: turn.content,
    }));
}

/**
 * The unified memory facade. `store` is the persistence adapter:
 *   load(scope)            -> rows for exactly this scope
 *   append(scope, turns)   -> persist turns under this scope
 * The production adapter (lib/ai/paris-engine.ts) binds this to the
 * PR #3161 Supabase store; tests bind the in-memory adapter below.
 * recall() re-filters by scope key even if an adapter over-returns, so
 * a leaky adapter cannot cross a tenant/user boundary through here.
 */
export function createParisMemory(store) {
  if (!store || typeof store.load !== 'function' || typeof store.append !== 'function') {
    throw new Error('PARIS_MEMORY_STORE_ADAPTER_REQUIRED');
  }
  return Object.freeze({
    async remember(scope, surface, turns) {
      resolveParisEngine(surface);
      const rows = normalizeTurns(turns).map((turn) => ({ ...turn, surface }));
      if (!rows.length) return 0;
      await store.append(verifiedScope(scope), rows);
      return rows.length;
    },
    async recall(scope, surface) {
      resolveParisEngine(surface);
      const verified = verifiedScope(scope);
      const rows = await store.load(verified);
      return (Array.isArray(rows) ? rows : [])
        .filter((row) => row && row.userId === verified.userId && row.sessionId === verified.sessionId)
        .map((row) => ({ role: row.role === 'user' ? 'user' : 'assistant', content: String(row.content ?? ''),
          ...(Object.hasOwn(SURFACE_ENTRY_POINTS, row.surface) ? { surface: row.surface } : {}) }))
        .filter((row) => row.content.trim().length > 0);
    },
  });
}

/** In-memory adapter: the reference adapter and the test double. */
export function createInMemoryParisStore() {
  const rows = [];
  return {
    rows,
    async load(scope) {
      return rows.filter((row) => row.sessionId === scope.sessionId && row.userId === scope.userId);
    },
    async append(scope, turns) {
      for (const turn of turns) rows.push({ sessionId: scope.sessionId, userId: scope.userId, ...turn });
    },
  };
}
