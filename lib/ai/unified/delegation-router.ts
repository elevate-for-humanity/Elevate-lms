/**
 * Delegation router (Item 5 / ledger Line 7).
 *
 * Assigns work strictly by the owner's role split (./roles.ts) and
 * REFUSES out-of-role assignment: asking for Lizzy to repair, Ellie to
 * verify, etc. throws OutOfRoleAssignmentError — it never silently
 * reassigns and never falls through to the intent router.
 *
 * Resolution goes through the existing AgentRegistry
 * (lib/ai/agent-registry.ts): the router looks up the registry entry for
 * the role's agent, and delegation reaches the engines registered behind
 * those entries with no change here.
 * ENGINES (Items 1-4, wired 2026-12-13): every unified agent has a live
 * engine — PARIS repairs through the canonical runtime, ELLIE checks
 * through lib/ellie, LIZZY produces through lib/ai/lizzy/engine.ts, ZORA
 * verifies through lib/ai/runtime/zora-verification.mjs — registered on
 * the shared surface by lib/ai/unified/executors.ts. No registry entry
 * is label-only; `engineSeam` remains in the delegation shape for
 * honesty reporting and is false for every agent.
 */
import { getAgentRegistry, type AgentRegistry } from '../agent-registry';
import { AIAgent, AgentStatus } from '../types';
import { ROLE_AGENT, roleForAgent, type UnifiedRole } from './roles';

export class OutOfRoleAssignmentError extends Error {
  constructor(
    public role: UnifiedRole,
    public requestedAgent: AIAgent,
    public requiredAgent: AIAgent,
  ) {
    super(
      `Out-of-role assignment refused: role "${role}" belongs to ${requiredAgent}, not ${requestedAgent}. ` +
        'The role split (Paris repairs, Ellie checks, Lizzy produces, Zora verifies) is enforced.',
    );
    this.name = 'OutOfRoleAssignmentError';
  }
}

export interface Delegation {
  role: UnifiedRole;
  agent: AIAgent;
  registryAgentId: string;
  /** True when the registry entry has no live engine yet on main (Items 1-4 seam). */
  engineSeam: boolean;
}

/**
 * Agents whose registry entry is a label, not a running engine. Empty
 * since the Items 1-4 wiring (2026-12-13, lib/ai/unified/executors.ts):
 * all four engines exist and are registered on the shared surface. Kept
 * as the honest-reporting hook should an engine ever be withdrawn.
 */
export const LABEL_ONLY_AGENTS: ReadonlySet<AIAgent> = new Set([]);

export class DelegationRouter {
  constructor(private registry: AgentRegistry = getAgentRegistry()) {}

  /** The only sanctioned assignment path: role determines the agent. */
  delegate(role: UnifiedRole): Delegation {
    const agent = ROLE_AGENT[role];
    return this.build(role, agent);
  }

  /**
   * Explicit-agent path, used by the shared chat surface when a caller
   * names an agent. Refuses (throws) when the named agent does not own
   * the role — including ROUTER, which owns no unified role.
   */
  assign(role: UnifiedRole, requestedAgent: AIAgent): Delegation {
    const required = ROLE_AGENT[role];
    const canonical = requestedAgent === AIAgent.PARS ? AIAgent.PARIS : requestedAgent;
    if (canonical !== required) {
      throw new OutOfRoleAssignmentError(role, requestedAgent, required);
    }
    return this.build(role, required);
  }

  /** Full routing table, for tests/audit: every role -> its agent. */
  routingTable(): Record<UnifiedRole, AIAgent> {
    return { ...ROLE_AGENT };
  }

  /** True if `agent` may perform `role`. */
  canPerform(agent: AIAgent, role: UnifiedRole): boolean {
    return roleForAgent(agent) === role;
  }

  private build(role: UnifiedRole, agent: AIAgent): Delegation {
    const entry = this.registry.getAgent(agent);
    if (!entry) throw new Error(`Agent ${agent} is not registered — cannot delegate role "${role}".`);
    if (entry.status !== AgentStatus.ACTIVE) {
      throw new Error(`Agent ${agent} (role "${role}") is not ACTIVE in the registry (status: ${entry.status}).`);
    }
    return {
      role,
      agent,
      registryAgentId: entry.id,
      engineSeam: LABEL_ONLY_AGENTS.has(agent),
    };
  }
}
