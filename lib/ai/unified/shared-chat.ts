/**
 * Shared chat surface (Item 5 / ledger Lines 6-7).
 *
 * One surface for all four agents: every message and every unified task
 * goes through the DelegationRouter (role split enforced) and the shared
 * memory (one scope-keyed store), and every unified task produces ONE
 * ConsolidatedResult.
 *
 * EXECUTOR SEAM (Items 1-4): an `AgentExecutor` is the plug-in point for
 * a real agent engine. Register one per agent as Items 1-4 land:
 *   surface.registerExecutor(AIAgent.PARIS, parisEngineExecutor) // Item 1
 *   surface.registerExecutor(AIAgent.ELLIE, ellieStudentExecutor) // Item 2
 *   surface.registerExecutor(AIAgent.LIZZY, lizzyEngineExecutor)  // Item 4
 *   surface.registerExecutor(AIAgent.ZORA,  zoraGateExecutor)    // Item 3/5
 * With no executor registered, the role's contribution is recorded as
 * `seam-pending` and the consolidated result stays incomplete — the
 * surface never fabricates an agent's contribution.
 */
import { AIAgent } from '../types';
import { DelegationRouter } from './delegation-router';
import {
  InMemorySharedMemory, assertScope,
  type MemoryScope, type SharedMemoryStore,
} from './shared-memory';
import {
  addContribution, createConsolidatedResult,
  type ConsolidatedResult,
} from './consolidated-result';
import { UNIFIED_ROLES, roleForAgent, type UnifiedRole } from './roles';

export interface AgentExecutorInput {
  taskId: string;
  role: UnifiedRole;
  title: string;
  scope: MemoryScope;
  memory: SharedMemoryStore;
  prior: Partial<Record<UnifiedRole, unknown>>;
}

export type AgentExecutor = (input: AgentExecutorInput) => Promise<{ output: unknown; verdict?: 'pass' | 'fail' }>;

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
    const key = `chat:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    await this.memory.write(s, key, { agent, text }, agent);
    return { agent, role: roleForAgent(agent), text, at: Date.now() };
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
      const delegation = this.router.delegate(role);
      const executor = this.executors.get(delegation.agent);
      if (!executor) {
        // SEAM: agent is a registry label on main; its Item 1-4 engine
        // plugs in via registerExecutor at merge time.
        addContribution(result, role, delegation.agent, null, { status: 'seam-pending' });
        continue;
      }
      try {
        const { output, verdict } = await executor({
          taskId, role, title, scope: s, memory: this.memory, prior: { ...prior },
        });
        prior[role] = output;
        addContribution(result, role, delegation.agent, output, { verdict });
      } catch (err) {
        addContribution(result, role, delegation.agent,
          { error: err instanceof Error ? err.message : String(err) }, { status: 'failed' });
      }
    }

    this.results.set(`${s.tenantId}::${s.userId}::${result.taskId}`, result);
    return result;
  }

  getResult(scope: MemoryScope, taskId: string): ConsolidatedResult | null {
    const s = assertScope(scope);
    return this.results.get(`${s.tenantId}::${s.userId}::${taskId}`) ?? null;
  }
}
