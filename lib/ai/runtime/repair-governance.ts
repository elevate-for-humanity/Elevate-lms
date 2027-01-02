/**
 * Coordinated-repair governance — ONE role model for PARIS repairs
 * (owner ruling, Dec 27, 2026: PARIS, Ellie, Lizzy and Zora work as one
 * governed team on the website, not four independent agents).
 *
 * Before this module, repair roles lived in two places that did not
 * agree: lib/ai/unified/roles.ts (the chat/task surface split:
 * repair→PARIS, check→ELLIE, produce→LIZZY, verify→ZORA) and the crew
 * specs in ./code-repair.ts (ZORA rules review, ELLIE acceptance
 * review, LIZZY landing review — all read-only, PARIS alone patches).
 * This module is the single role model the REPAIR layer enforces:
 *
 *   PARIS — coordinator: plans, patches (the only patcher), publishes,
 *           and is the only deploy claimant.
 *   ZORA  — tester/verifier: records verdicts and test-gate results.
 *           Her verdict is a recorded QA signal that can flag rework
 *           (Dec 8, 2026 no-bottleneck rule): it never silently blocks
 *           an unrelated repair, and it is NOT the deploy gate. The
 *           hard gate is the recorded test-gate result below.
 *   ELLIE — customer/student-facing comms for the repair only.
 *   LIZZY — admin/media/docs for the repair only.
 *
 * ELLIE and LIZZY may not patch, publish, or claim a deployment; an
 * out-of-lane attempt is refused with REPAIR_ROLE_FORBIDDEN and the
 * refusal is recorded in the repair's event log.
 *
 * The event log is the append-only public.paris_repair_events table
 * (migration 20261228060000): every governed transition — intake,
 * claim, lane assignment, lane verdict, test-gate result, deploy
 * claim, deploy refusal — appends one row keyed by the repair's one
 * ID. The deployment identity is per repair: the first deploy claim
 * for a repair ID is recorded there, and a second claim for the same
 * repair ID is refused (REPAIR_DEPLOY_ALREADY_CLAIMED). This layer
 * sits UNDER the existing per-SHA release claim
 * (scripts/gcp/claim-approved-release.mjs), which remains the
 * release-level authority and is not modified.
 *
 * Named tension, kept visible on purpose: the crew specs still ask
 * ELLIE for an ACCEPTANCE verdict and LIZZY for a LANDING verdict —
 * those verdict lines are how their comms/docs pieces sign the run
 * record, and recordParisCrewConvergence still records them. The lane
 * permissions above govern WRITES (patch/publish/deploy), which the
 * verdict lines never perform; the unified surface's check/produce
 * names remain the chat/task vocabulary for the same two agents.
 */

export type RepairActor = 'PARIS' | 'ELLIE' | 'LIZZY' | 'ZORA';

export type RepairAction =
  | 'coordinate'
  | 'plan'
  | 'patch'
  | 'claim'
  | 'publish'
  | 'test-gate'
  | 'verify'
  | 'record-verdict'
  | 'comms'
  | 'admin-docs'
  | 'deploy-claim';

export interface RepairLaneModel {
  /** The lane name recorded on every event this actor appends. */
  lane: string;
  summary: string;
  actions: readonly RepairAction[];
}

/** The one role model for coordinated repairs. Do not extend without owner direction. */
export const REPAIR_ROLE_MODEL: Readonly<Record<RepairActor, RepairLaneModel>> = {
  PARIS: {
    lane: 'coordination',
    summary: 'Coordinator: plans, patches (only patcher), publishes, and is the only deploy claimant.',
    actions: ['coordinate', 'plan', 'patch', 'claim', 'publish', 'test-gate', 'deploy-claim'],
  },
  ZORA: {
    lane: 'verification',
    summary: 'Tester/verifier: records verdicts and test-gate results. A verdict flags rework; it never silently blocks an unrelated repair.',
    actions: ['verify', 'test-gate', 'record-verdict'],
  },
  ELLIE: {
    lane: 'comms',
    summary: 'Customer/student-facing communications for the repair only. No patching, no publishing, no deploy.',
    actions: ['comms', 'record-verdict'],
  },
  LIZZY: {
    lane: 'admin-docs',
    summary: 'Administration, media, and documentation for the repair only. No patching, no publishing, no deploy.',
    actions: ['admin-docs', 'record-verdict'],
  },
};

export const REPAIR_COORDINATOR: RepairActor = 'PARIS';
export const REPAIR_ACTORS: readonly RepairActor[] = ['PARIS', 'ELLIE', 'LIZZY', 'ZORA'];
/** The crew lanes claimed under the coordinator on every repair, in claim order. */
export const REPAIR_CREW_LANES: readonly RepairActor[] = ['ZORA', 'ELLIE', 'LIZZY'];

export function isRepairActor(value: string): value is RepairActor {
  return (REPAIR_ACTORS as readonly string[]).includes(value);
}

export function repairLaneFor(actor: RepairActor): string {
  return REPAIR_ROLE_MODEL[actor].lane;
}

export function repairActionAllowed(actor: RepairActor, action: RepairAction): boolean {
  return REPAIR_ROLE_MODEL[actor].actions.includes(action);
}

export class RepairGovernanceError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'RepairGovernanceError';
    this.code = code;
  }
}

/** Refuse an out-of-lane action with the named governance error. */
export function assertRepairAction(actor: RepairActor, action: RepairAction): void {
  if (!repairActionAllowed(actor, action)) throw new RepairGovernanceError('REPAIR_ROLE_FORBIDDEN');
}

/* ------------------------------------------------------------------ */
/* Append-only per-repair event log                                    */
/* ------------------------------------------------------------------ */

export type RepairEventType =
  | 'intake'
  | 'claim'
  | 'lane-assignment'
  | 'lane-verdict'
  | 'lease-granted'
  | 'lease-released'
  | 'test-gate-result'
  | 'deploy-claimed'
  | 'deploy-refused'
  | 'inference-fallback'
  | 'role-refused';

export interface RepairEventInput {
  repairId: string;
  actor: RepairActor;
  event: RepairEventType;
  payload?: Record<string, unknown>;
}

export interface RepairEventRecord extends RepairEventInput {
  role: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface RepairEventStore {
  append(input: RepairEventInput): Promise<RepairEventRecord>;
  list(repairId: string): Promise<RepairEventRecord[]>;
}

function toRecord(input: RepairEventInput, createdAt: string): RepairEventRecord {
  return {
    repairId: input.repairId,
    actor: input.actor,
    role: repairLaneFor(input.actor),
    event: input.event,
    payload: input.payload ?? {},
    createdAt,
  };
}

/** In-memory store for tests and local harnesses; same semantics as the Supabase store. */
export function createInMemoryRepairEventStore(): RepairEventStore & { events: RepairEventRecord[] } {
  const events: RepairEventRecord[] = [];
  return {
    events,
    async append(input) {
      const record = toRecord(input, new Date().toISOString());
      events.push(record);
      return record;
    },
    async list(repairId) {
      return events.filter((event) => event.repairId === repairId);
    },
  };
}

function isMissingEventLogError(error: any): boolean {
  const code = String(error?.code ?? '');
  const message = String(error?.message ?? error ?? '');
  return (
    code === '42P01' ||
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    (message.includes('paris_repair_events') && /does not exist|Could not find/i.test(message)) ||
    (message.includes('record_paris_repair_event') && /does not exist|Could not find/i.test(message)) ||
    (message.includes('read_paris_repair_events') && /does not exist|Could not find/i.test(message))
  );
}

/**
 * Supabase-backed store over public.paris_repair_events. The table is
 * fully revoked (mirroring paris_execution_runs); appends and reads go
 * through the security-definer functions record_paris_repair_event /
 * read_paris_repair_events, which only service_role may execute. When
 * the migration has not landed in an environment, every operation
 * fails with REPAIR_EVENT_LOG_UNAVAILABLE so callers can degrade
 * honestly instead of faking a log.
 */
export function createSupabaseRepairEventStore(db: any): RepairEventStore {
  return {
    async append(input) {
      let data: any;
      let error: any;
      try {
        ({ data, error } = await db.rpc('record_paris_repair_event', {
          p_repair_id: input.repairId,
          p_actor: input.actor,
          p_role: repairLaneFor(input.actor),
          p_event: input.event,
          p_payload: input.payload ?? {},
        }));
      } catch (thrown) {
        // A client that cannot call the function at all (no rpc seam,
        // transport failure) means the log is not wired here.
        if (isMissingEventLogError(thrown)) throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
        throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
      }
      if (error) {
        if (isMissingEventLogError(error)) throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
        throw error;
      }
      const row = Array.isArray(data) ? data[0] : data;
      return toRecord(input, typeof row?.created_at === 'string' ? row.created_at : new Date().toISOString());
    },
    async list(repairId) {
      let data: any;
      let error: any;
      try {
        ({ data, error } = await db.rpc('read_paris_repair_events', { p_repair_id: repairId, p_limit: 500 }));
      } catch (thrown) {
        if (isMissingEventLogError(thrown)) throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
        throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
      }
      if (error) {
        if (isMissingEventLogError(error)) throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
        throw error;
      }
      if (!Array.isArray(data)) throw new RepairGovernanceError('REPAIR_EVENT_LOG_UNAVAILABLE');
      return data.map((row: any) => ({
        repairId: String(row.repair_id ?? repairId),
        actor: row.actor as RepairActor,
        role: String(row.role ?? ''),
        event: row.event as RepairEventType,
        payload: (row.payload ?? {}) as Record<string, unknown>,
        createdAt: String(row.created_at ?? ''),
      }));
    },
  };
}

export async function recordRepairEvent(store: RepairEventStore, input: RepairEventInput): Promise<RepairEventRecord> {
  return store.append(input);
}

/** Assert a lane permission; on refusal, record the refusal in the log before throwing. */
export async function assertGovernedRepairAction(
  store: RepairEventStore,
  input: { repairId: string; actor: RepairActor; action: RepairAction },
): Promise<void> {
  try {
    assertRepairAction(input.actor, input.action);
  } catch (error) {
    await store
      .append({ repairId: input.repairId, actor: input.actor, event: 'role-refused', payload: { action: input.action, reason: 'REPAIR_ROLE_FORBIDDEN' } })
      .catch(() => undefined);
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Lane verdicts (recorded signal — never a deploy gate)               */
/* ------------------------------------------------------------------ */

export async function recordLaneVerdict(
  store: RepairEventStore,
  input: { repairId: string; actor: RepairActor; verdict: string; line?: string | null; note?: string | null },
): Promise<RepairEventRecord> {
  await assertGovernedRepairAction(store, { repairId: input.repairId, actor: input.actor, action: 'record-verdict' });
  return store.append({
    repairId: input.repairId,
    actor: input.actor,
    event: 'lane-verdict',
    payload: { verdict: input.verdict, line: input.line ?? null, note: input.note ?? null },
  });
}

/* ------------------------------------------------------------------ */
/* Test gate + per-repair deploy identity                              */
/* ------------------------------------------------------------------ */

export async function recordRepairTestGateResult(
  store: RepairEventStore,
  input: { repairId: string; actor: RepairActor; passed: boolean; evidence?: Record<string, unknown> },
): Promise<RepairEventRecord> {
  await assertGovernedRepairAction(store, { repairId: input.repairId, actor: input.actor, action: 'test-gate' });
  return store.append({
    repairId: input.repairId,
    actor: input.actor,
    event: 'test-gate-result',
    payload: { passed: input.passed, ...(input.evidence ?? {}) },
  });
}

export function latestTestGateResult(events: readonly RepairEventRecord[]): RepairEventRecord | null {
  const results = events.filter((event) => event.event === 'test-gate-result');
  return results.length ? results[results.length - 1] : null;
}

export function repairDeploymentClaim(events: readonly RepairEventRecord[]): RepairEventRecord | null {
  return events.find((event) => event.event === 'deploy-claimed') ?? null;
}

/**
 * Claim the one deployment identity for a repair. Layered under the
 * per-SHA release claim: that claim still decides which run owns a
 * release of a given SHA; this claim decides that a given REPAIR is
 * deployed at most once, by the coordinator, and only after a passing
 * test-gate result is on the repair's own record.
 *
 * Refusals are appended to the log as 'deploy-refused' before the
 * named error is thrown:
 *   REPAIR_ROLE_FORBIDDEN        — claimant is not the coordinator
 *   REPAIR_DEPLOY_ALREADY_CLAIMED — this repair already has a claim
 *   REPAIR_TEST_GATE_REQUIRED    — no passing gate result recorded
 *   REPAIR_EVENT_LOG_UNAVAILABLE — the log itself cannot be read
 */
export async function claimRepairDeployment(
  store: RepairEventStore,
  input: { repairId: string; actor: RepairActor; releaseSha: string },
): Promise<RepairEventRecord> {
  await assertGovernedRepairAction(store, { repairId: input.repairId, actor: input.actor, action: 'deploy-claim' });
  const events = await store.list(input.repairId);
  const refuse = async (code: string): Promise<never> => {
    await store
      .append({ repairId: input.repairId, actor: input.actor, event: 'deploy-refused', payload: { reason: code, releaseSha: input.releaseSha } })
      .catch(() => undefined);
    throw new RepairGovernanceError(code);
  };
  if (repairDeploymentClaim(events)) return refuse('REPAIR_DEPLOY_ALREADY_CLAIMED');
  const gate = latestTestGateResult(events);
  if (!gate || gate.payload?.passed !== true) return refuse('REPAIR_TEST_GATE_REQUIRED');
  return store.append({
    repairId: input.repairId,
    actor: input.actor,
    event: 'deploy-claimed',
    payload: { releaseSha: input.releaseSha, claimedAt: new Date().toISOString() },
  });
}

/* ------------------------------------------------------------------ */
/* Truthful team state for display                                     */
/* ------------------------------------------------------------------ */

export type RepairTeamState =
  | 'queued'
  | 'assigned'
  | 'testing'
  | 'deploying'
  | 'blocked'
  | 'deployed'
  | 'verified-undeployed'
  | 'failed';

/**
 * The honest state mapping the admin supervision view displays. It is
 * derived only from the repair row's real status and release_sha:
 * a repair is 'deployed' only when it is verified AND a release SHA
 * is recorded; 'verified' without one is named, never dressed up.
 */
export function teamStateForRepair(repair: { status?: string | null; release_sha?: string | null }): RepairTeamState {
  switch (repair.status) {
    case 'queued':
      return 'queued';
    case 'dispatched':
    case 'patching':
      return 'assigned';
    case 'validating':
    case 'verifying':
      return 'testing';
    case 'deploying':
      return 'deploying';
    case 'blocked':
      return 'blocked';
    case 'failed':
      return 'failed';
    case 'verified':
      return repair.release_sha ? 'deployed' : 'verified-undeployed';
    default:
      return 'blocked';
  }
}
