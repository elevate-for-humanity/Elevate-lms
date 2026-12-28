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
 * REPAIR-LAYER ENFORCEMENT (Dec 27, 2026): for coordinated code
 * repairs, the same four agents operate under the one role model in
 * lib/ai/runtime/repair-governance.ts (REPAIR_ROLE_MODEL), which the
 * repair layer actually enforces: PARIS coordinates/patches and is
 * the only deploy claimant, ZORA verifies, ELLIE owns the repair's
 * customer-facing comms, LIZZY its admin/docs. The check/produce
 * names above remain this surface's vocabulary for ELLIE/LIZZY; the
 * governance module is where their repair-lane write permissions
 * (comms-only, admin/docs-only) are refused or allowed.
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

/** The only agent identities the unified surface may emit. */
export const CANONICAL_AGENT_NAMES: readonly AIAgent[] = UNIFIED_ROLES.map((role) => ROLE_AGENT[role]);

/**
 * Identity on the unified surface is ASSIGNED by the surface (the role
 * split above), never self-declared by an engine's payload. A value
 * that carries its own `agent` / `writtenBy` identity field is
 * corrected to the canonical agent for the role it was produced
 * under, so a stored consolidated result can never disagree with the
 * shared-memory provenance recorded for the same work.
 *
 * Why this exists (Dec 14, 2026): the engines production proof row's
 * result_json labeled the check contribution's agent "ELLA" while
 * public.agent_memory recorded the same check's written_by as
 * "ELLIE". No code path in this layer ever held the string "ELLA" —
 * the wrong label arrived inside free-form payload content, and the
 * surface had no guard that would catch a non-canonical identity at
 * its emission boundaries. This helper is that guard; it is applied
 * where contributions are recorded (consolidated-result.ts) and where
 * executor memory writes land (shared-chat.ts). Non-object values and
 * objects without identity fields pass through untouched, and the
 * input is never mutated.
 */
export function withCanonicalAgentIdentity(value: unknown, agent: AIAgent): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  let corrected: Record<string, unknown> | null = null;
  for (const field of ['agent', 'writtenBy'] as const) {
    if (typeof record[field] === 'string' && record[field] !== agent) {
      corrected ??= { ...record };
      corrected[field] = agent;
    }
  }
  return corrected ?? value;
}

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
