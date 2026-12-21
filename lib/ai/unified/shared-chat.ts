/**
 * Shared chat surface (Item 5 / ledger Lines 6-7).
 *
 * One surface for all four agents: every message and every unified task
 * goes through the DelegationRouter (role split enforced) and the shared
 * memory (one scope-keyed store), and every unified task produces ONE
 * ConsolidatedResult.
 *
 * EXECUTOR SEAM (Items 1-4): an `AgentExecutor` is the plug-in point for
 * a real agent engine. The production executors for all four agents are
 * registered by lib/ai/unified/executors.ts (`createUnifiedSurface`),
 * which the platform autopilot tick drives via `drainUnifiedTasks`.
 * With no executor registered, the role's contribution is recorded as
 * `seam-pending` and the consolidated result stays incomplete — the
 * surface never fabricates an agent's contribution.
 */
import { AIAgent } from '../types';
import { DelegationRouter } from './delegation-router';
import {
  InMemorySharedMemory, MemoryScopeError, assertScope, scopeKey,
  type MemoryScope, type SharedMemoryStore,
} from './shared-memory';
import {
  addContribution, createConsolidatedResult,
  type ConsolidatedResult,
} from './consolidated-result';
import { ROLE_AGENT, UNIFIED_ROLES, roleForAgent, withCanonicalAgentIdentity, type UnifiedRole } from './roles';

export interface AgentExecutorInput {
  taskId: string;
  role: UnifiedRole;
  title: string;
  scope: MemoryScope;
  memory: SharedMemoryStore;
  prior: Partial<Record<UnifiedRole, unknown>>;
}

export type AgentExecutor = (input: AgentExecutorInput) => Promise<{ output: unknown; verdict?: 'pass' | 'fail'; status?: 'pending' }>;

/** Limit the executor to the task owner's data and preserve the writer's identity. */
function executorMemory(store: SharedMemoryStore, owner: MemoryScope, agent: AIAgent): SharedMemoryStore {
  function owned(scope: MemoryScope): MemoryScope {
    const s = assertScope(scope);
    if (s.tenantId !== owner.tenantId || s.userId !== owner.userId) {
      throw new MemoryScopeError('Executor memory belongs to the current task owner.');
    }
    return { ...owner };
  }
  return {
    async read(scope, key) { return store.read(owned(scope), key); },
    async list(scope) { return store.list(owned(scope)); },
    async forget(scope, key) { return store.forget(owned(scope), key); },
    async write(scope, key, value, writtenBy) {
      if (writtenBy !== agent) throw new MemoryScopeError('An executor must record its own writer identity.');
      // Identity is assigned by the surface, not self-declared: an
      // identity field embedded in the written value is corrected to
      // the executor's canonical agent, so the stored value can never
      // contradict the entry's writtenBy provenance.
      return store.write(owned(scope), key, withCanonicalAgentIdentity(value, agent), writtenBy);
    },
  };
}

export interface ChatMessage {
  agent: AIAgent;
  role: UnifiedRole | null;
  text: string;
  at: number;
}

export class SharedChatSurface {
  private executors = new Map<AIAgent, AgentExecutor>();
  private results = new Map<string, ConsolidatedResult>();

  constructor(
    readonly memory: SharedMemoryStore = new InMemorySharedMemory(),
    private router: DelegationRouter = new DelegationRouter(),
  ) {}

  registerExecutor(agent: AIAgent, executor: AgentExecutor): void {
    this.executors.set(agent === AIAgent.PARS ? AIAgent.PARIS : agent, executor);
  }

  hasExecutor(agent: AIAgent): boolean {
    return this.executors.has(agent === AIAgent.PARS ? AIAgent.PARIS : agent);
  }

  /**
   * Post a message on the one shared surface. The message is written to
   * shared memory under the caller's scope, so any other agent (same
   * scope) can recall it — and no other scope can.
   */
  async postMessage(scope: MemoryScope, agent: AIAgent, text: string): Promise<ChatMessage> {
    const s = assertScope(scope);
    const role = roleForAgent(agent);
    if (!role) throw new Error('Only unified team members may post to team chat.');
    const key = `chat:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    await this.memory.write(s, key, { agent, text }, agent);
    return { agent, role, text, at: Date.now() };
  }

  /** Recall a fact from shared memory — identical result whichever agent asks. */
  async recall(scope: MemoryScope, key: string): Promise<unknown> {
    const entry = await this.memory.read(assertScope(scope), key);
    return entry?.value ?? null;
  }

  async remember(scope: MemoryScope, key: string, value: unknown, writtenBy: AIAgent): Promise<void> {
    await this.memory.write(assertScope(scope), key, value, writtenBy);
  }

  /**
   * Run one task through all four roles in split order
   * (repair -> check -> produce -> verify) and return the single
   * consolidated result. Role assignment is delegated, never chosen by
   * the caller; an executor that throws records a `failed` contribution
   * and the run continues so Zora still sees the full picture.
   */
  async runUnifiedTask(taskId: string, scope: MemoryScope, title: string): Promise<ConsolidatedResult> {
    const s = assertScope(scope);
    const result = createConsolidatedResult(taskId, s, title);
    const prior: Partial<Record<UnifiedRole, unknown>> = {};

    for (const role of UNIFIED_ROLES) {
      const agent = ROLE_AGENT[role];
      try {
        const delegation = this.router.delegate(role);
        const executor = this.executors.get(delegation.agent);
        if (!executor) {
          addContribution(result, role, agent, null, { status: 'seam-pending' });
          prior[role] = { status: 'seam-pending' };
          continue;
        }
        const { output, verdict, status } = await executor({
          taskId: result.taskId, role, title, scope: { ...s }, memory: executorMemory(this.memory, s, agent),
          prior: structuredClone(prior),
        });
        const snapshot = structuredClone(output);
        addContribution(result, role, agent, snapshot, { verdict, status });
        prior[role] = result.contributions[role]?.output;
      } catch (err) {
        const failure = { error: err instanceof Error ? err.message : String(err) };
        addContribution(result, role, agent, failure, { status: 'failed' });
        prior[role] = failure;
      }
    }

    this.results.set(scopeKey(s, result.taskId), structuredClone(result));
    return result;
  }

  getResult(scope: MemoryScope, taskId: string): ConsolidatedResult | null {
    const s = assertScope(scope);
    return structuredClone(this.results.get(scopeKey(s, taskId)) ?? null);
  }
}
