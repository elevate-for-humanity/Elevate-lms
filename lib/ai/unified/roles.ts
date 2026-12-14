/**
 * Unified agent surface — role split (Item 5, PARIS unification).
 *
 * Owner's enforced role split:
 *   repair  -> PARIS   (repairs / engineering fixes)
 *   check   -> ELLIE   (checks / student-side & admissions checking)
 *   produce -> LIZZY   (produces / admin & course production)
 *   verify  -> ZORA    (verifies / independent verification gate)
 *
 * This module is the single source of truth for that mapping. The
 * delegation router (./delegation-router.ts) refuses any assignment
 * that contradicts it.
 *
 * ENGINES (Items 1-4, wired 2026-12-13): agents are resolved through
 * lib/ai/agent-registry.ts, and every registry entry has a live engine
 * behind it — PARIS, ELLIE, LIZZY and ZORA all run as engines, none is
 * a label. The engines plug in behind the executor seam in
 * ./shared-chat.ts via lib/ai/unified/executors.ts, with no change here.
 * This layer never rebuilds an agent; it only routes to the registry
 * entry.
 */
import { AIAgent } from '../types';

export type UnifiedRole = 'repair' | 'check' | 'produce' | 'verify';

export const UNIFIED_ROLES: readonly UnifiedRole[] = [
  'repair',
  'check',
  'produce',
  'verify',
] as const;

/** Canonical role -> agent mapping. Do not extend without owner direction. */
export const ROLE_AGENT: Readonly<Record<UnifiedRole, AIAgent>> = {
  repair: AIAgent.PARIS,
  check: AIAgent.ELLIE,
  produce: AIAgent.LIZZY,
  verify: AIAgent.ZORA,
};

/** Reverse lookup: agent -> its one permitted unified role (ROUTER has none). */
export function roleForAgent(agent: AIAgent): UnifiedRole | null {
  const canonical = agent === AIAgent.PARS ? AIAgent.PARIS : agent;
  for (const role of UNIFIED_ROLES) {
    if (ROLE_AGENT[role] === canonical) return role;
  }
  return null;
}

export function agentForRole(role: UnifiedRole): AIAgent {
  return ROLE_AGENT[role];
}

export function isUnifiedRole(value: string): value is UnifiedRole {
  return (UNIFIED_ROLES as readonly string[]).includes(value);
}
