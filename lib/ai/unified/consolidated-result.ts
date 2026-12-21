/**
 * Consolidated result (Item 5 / ledger Line 7).
 *
 * ONE record per task carrying all four roles' contributions:
 * Paris (repair), Ellie (check), Lizzy (produce), Zora (verify).
 * A record is `complete` only when every role has contributed AND
 * Zora's verification verdict is present. A missing role or a seam-pending
 * contribution (agent still a label on main) keeps the record incomplete —
 * nothing here can be marked done on fewer than four roles.
 */
import { AIAgent } from '../types';
import { UNIFIED_ROLES, ROLE_AGENT, withCanonicalAgentIdentity, type UnifiedRole } from './roles';
import type { MemoryScope } from './shared-memory';
import { assertScope } from './shared-memory';

export type ContributionStatus = 'contributed' | 'seam-pending' | 'pending' | 'failed';

export interface RoleContribution {
  role: UnifiedRole;
  agent: AIAgent;
  status: ContributionStatus;
  output: unknown;
  at: number;
  /** Zora only: verification verdict. Required for completeness. */
  verdict?: 'pass' | 'fail';
}

export interface ConsolidatedResult {
  taskId: string;
  scope: MemoryScope;
  title: string;
  contributions: Partial<Record<UnifiedRole, RoleContribution>>;
  createdAt: number;
  updatedAt: number;
}

export function createConsolidatedResult(taskId: string, scope: MemoryScope, title: string): ConsolidatedResult {
  if (!taskId?.trim()) throw new Error('Consolidated result requires a taskId.');
  const now = Date.now();
  return { taskId: taskId.trim(), scope: assertScope(scope), title, contributions: {}, createdAt: now, updatedAt: now };
}

/**
 * Add one role's contribution. Enforces the role split at the record
 * level too: a contribution whose agent does not own the role is refused.
 */
export function addContribution(
  result: ConsolidatedResult,
  role: UnifiedRole,
  agent: AIAgent,
  output: unknown,
  opts: { status?: ContributionStatus; verdict?: 'pass' | 'fail' } = {},
): ConsolidatedResult {
  const canonical = agent === AIAgent.PARS ? AIAgent.PARIS : agent;
  if (ROLE_AGENT[role] !== canonical) {
    throw new Error(`Contribution refused: role "${role}" belongs to ${ROLE_AGENT[role]}, not ${agent}.`);
  }
  const status = opts.status ?? 'contributed';
  if (role === 'verify' && status === 'contributed' && opts.verdict !== 'pass' && opts.verdict !== 'fail') {
    throw new Error('A contributed Zora verification must carry a verdict (pass|fail).');
  }
  result.contributions[role] = {
    role, agent: canonical,
    // The surface assigns identity: an identity field embedded in the
    // executor's own output is corrected to the role's canonical agent,
    // so result_json can never label a contribution with a name that
    // disagrees with the shared-memory provenance for the same work.
    output: withCanonicalAgentIdentity(output, canonical),
    status,
    verdict: opts.verdict,
    at: Date.now(),
  };
  result.updatedAt = Date.now();
  return result;
}

export function missingRoles(result: ConsolidatedResult): UnifiedRole[] {
  return UNIFIED_ROLES.filter((r) => result.contributions[r]?.status !== 'contributed');
}

/**
 * Completeness = all four roles contributed with real output AND Zora
 * recorded a verdict. `seam-pending` (label-only agent) never counts.
 */
export function isComplete(result: ConsolidatedResult): boolean {
  if (missingRoles(result).length > 0) return false;
  return result.contributions.verify?.verdict === 'pass';
}

export function consolidatedStatus(result: ConsolidatedResult): 'complete' | 'incomplete' {
  return isComplete(result) ? 'complete' : 'incomplete';
}
