/**
 * lib/ai/supervisor/journey-supervisor.ts
 *
 * Typed TS surface for the Journey Supervisor. The runtime core is
 * lib/ai/supervisor/journey-supervisor.mjs (the zora-verification
 * precedent: .mjs core in the runtime tree, TS callers bind through
 * this re-export). The supervisor watches repairs traveling the
 * PARIS journey against the Supabase ledger, records its verdicts
 * as paris_repair_events rows (actor 'journey-supervisor', role
 * 'SUPERVISOR'), and never mutates a repair or blocks the road.
 */

import {
  SUPERVISOR_ACTOR,
  SUPERVISOR_EVENT,
  SUPERVISOR_ROLE,
  SUPERVISOR_STALL_AFTER_MS,
  SUPERVISOR_WINDOW_MS,
  evaluateJourneySupervision as evaluateJourneySupervisionImpl,
  resolveJourneyOwner as resolveJourneyOwnerImpl,
  runJourneySupervisor as runJourneySupervisorImpl,
} from './journey-supervisor.mjs';

export {
  SUPERVISOR_ACTOR,
  SUPERVISOR_EVENT,
  SUPERVISOR_ROLE,
  SUPERVISOR_STALL_AFTER_MS,
  SUPERVISOR_WINDOW_MS,
};

export interface JourneyRepairRow {
  id: string;
  status: string;
  error_code?: string | null;
  owner_agent?: string | null;
  release_sha?: string | null;
  verification?: unknown;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface JourneyRepairEvent {
  event: string;
  actor?: string;
  role?: string;
  payload?: Record<string, any> | null;
  created_at?: string;
}

export interface JourneyPhaseJob {
  phase: string;
  status: string;
}

export interface JourneyComplianceRow {
  action: string;
  details?: Record<string, any> | null;
  created_at?: string;
}

export interface JourneyDeviation {
  code: string;
  detail: string;
}

export interface JourneyEvaluation {
  repairId: string;
  verdict: 'conforming' | 'deviation';
  deviations: JourneyDeviation[];
  owner: string | null;
  ownerSource: string | null;
  repairStatus: string;
  phases: string[];
  signedCount: number;
  stateKey: string;
  checkedAt: string;
}

export interface JourneySupervisorSummary {
  checked: number;
  conforming: number;
  deviations: number;
  written: number;
  unchanged: number;
  errors: Array<{ repairId: string; stage: string; message: string }>;
  verdicts: JourneyEvaluation[];
}

export const resolveJourneyOwner = resolveJourneyOwnerImpl as (
  repair: JourneyRepairRow,
  events: JourneyRepairEvent[],
) => { owner: string | null; source: string | null };

export const evaluateJourneySupervision = evaluateJourneySupervisionImpl as (input: {
  repair: JourneyRepairRow;
  events: JourneyRepairEvent[];
  phaseJobs: JourneyPhaseJob[];
  compliance: JourneyComplianceRow[];
  now: Date;
}) => JourneyEvaluation;

export const runJourneySupervisor = runJourneySupervisorImpl as (
  db: { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => Promise<any> },
  options?: { now?: Date; windowMs?: number; limit?: number },
) => Promise<JourneySupervisorSummary>;
