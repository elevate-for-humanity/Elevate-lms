/**
 * lib/ai/supervisor/journey-supervisor.mjs
 *
 * The Journey Supervisor (owner order, Jan 1, 2027, ~11:10 p.m. ET —
 * Crew 3 item 5): while the unified team runs unattended, something
 * stands in front of it making sure repairs traveling the journey
 * are doing what they are supposed to do. This is that supervisor.
 *
 * It watches repairs in flight against the single source of truth —
 * the Supabase ledger (paris_code_repairs, paris_repair_events,
 * paris_repair_phase_jobs, compliance_events) — never Dev Studio
 * chat claims, and verifies each repair's evidence as it stands:
 *
 *   OWNERSHIP        the repair is owned by an AGENT (owner-
 *                    attribution event → lane-assignment event →
 *                    owner_agent column, in that order — the owner's
 *                    ruling that repairs carry the agent's name, not
 *                    hers). No owner on a live repair is a deviation.
 *   STAGE_TRAIL      a repair that has moved past intake carries
 *                    phase-job records — the journey leaves a trail.
 *   SUPERSESSION     no repair is written off because its workflow
 *                    run was superseded (the Jan 1 census's largest
 *                    failure family, 241 repairs). Any recurrence is
 *                    named the day it happens.
 *   PLANNER_LOOP     the planner failure families that circled
 *                    instead of patching (repeated inspection / no
 *                    progress / repeated invalid action) are named
 *                    per repair, not buried in an error string.
 *   CERTIFIED_CLOSURE a 'verified' repair holds ZORA's signed
 *                    verdict in compliance_events (matched on
 *                    details->>'repairId', action zora.verdict_signed).
 *   SIGNED_BUT_MARKED_FAILED  the inverse tear: a signed verdict
 *                    exists but the repair row reads 'failed' — the
 *                    journey completed and the record says otherwise.
 *   STALL            an active-state repair untouched for more than
 *                    SUPERVISOR_STALL_AFTER_MS (6h) is named.
 *
 * The supervisor SUPERVISES; it never blocks the road and never
 * mutates a repair. Its only writes are its own verdict records:
 *   - paris_repair_events rows through the sanctioned security-
 *     definer append (record_paris_repair_event): actor
 *     'journey-supervisor', role 'SUPERVISOR', event
 *     'supervisor.verdict', idempotent per verdict-state (a repair
 *     whose computed state has not changed since the last recorded
 *     verdict gets no new row);
 *   - one notifications upsert per deviating repair per day.
 *
 * A TS surface with the typed contract lives in
 * lib/ai/supervisor/journey-supervisor.ts (the zora-verification
 * precedent: the runtime core is .mjs, TS callers bind through the
 * re-export).
 */

import { createHash } from 'node:crypto';

export const SUPERVISOR_ACTOR = 'journey-supervisor';
export const SUPERVISOR_ROLE = 'SUPERVISOR';
export const SUPERVISOR_EVENT = 'supervisor.verdict';
export const SUPERVISOR_STALL_AFTER_MS = 6 * 60 * 60 * 1000;
export const SUPERVISOR_WINDOW_MS = 24 * 60 * 60 * 1000;

const TERMINAL_STATUSES = new Set(['verified', 'failed']);
const ACTIVE_STATUSES = new Set(['queued', 'dispatched', 'patching', 'validating', 'deploying', 'verifying']);
const SUPERSESSION_CODE = 'SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED';
const PLANNER_LOOP_PREFIXES = [
  'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INSPECTION',
  'PARIS_PATCH_FAILED: PARIS_PLANNER_NO_PROGRESS',
  'PARIS_PATCH_FAILED: PARIS_PLANNER_REPEATED_INVALID_ACTION',
];

function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort()
    .map((key) => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
}

function stateKeyOf(parts) {
  return createHash('sha256').update(canonical(parts), 'utf8').digest('hex');
}

/** Ownership, in the owner's settled read order: the owner-
 * attribution event of record, then lane assignment, then the
 * owner_agent column the claim path stamps. */
export function resolveJourneyOwner(repair, events) {
  const attributions = events.filter((e) => e.event === 'owner-attribution');
  const latestAttribution = attributions[attributions.length - 1];
  const attributed = latestAttribution?.payload?.ownerAgent;
  if (typeof attributed === 'string' && attributed.trim()) {
    return { owner: attributed, source: 'owner-attribution' };
  }
  const assignments = events.filter((e) => e.event === 'lane-assignment');
  const latestAssignment = assignments[assignments.length - 1];
  const lane = latestAssignment?.payload?.lane;
  if (typeof lane === 'string' && lane.trim()) {
    return { owner: lane, source: 'lane-assignment' };
  }
  if (typeof repair.owner_agent === 'string' && repair.owner_agent.trim()) {
    return { owner: repair.owner_agent, source: 'owner_agent' };
  }
  return { owner: null, source: null };
}

/**
 * The pure evaluator. Input is one repair's full ledger picture;
 * output is the verdict the supervisor records. No I/O.
 *
 * @param {{repair: object, events: object[], phaseJobs: object[],
 *   compliance: object[], now: Date}} input
 */
export function evaluateJourneySupervision({ repair, events, phaseJobs, compliance, now }) {
  const deviations = [];
  const { owner, source: ownerSource } = resolveJourneyOwner(repair, events ?? []);

  if (!owner) {
    deviations.push({
      code: 'NO_OWNER',
      detail: 'No owner-attribution event, no lane-assignment event, and an empty owner_agent column: the repair carries no owning agent.',
    });
  }

  const phases = (phaseJobs ?? []).map((j) => `${j.phase}:${j.status}`).sort();
  if ((phaseJobs ?? []).length === 0 && repair.status !== 'queued') {
    deviations.push({
      code: 'STAGE_TRAIL_MISSING',
      detail: `Repair is in status '${repair.status}' with zero paris_repair_phase_jobs rows: it moved without leaving the journey's stage trail.`,
    });
  }

  if (repair.error_code === SUPERSESSION_CODE) {
    deviations.push({
      code: 'SUPERSEDED_WRITE_OFF',
      detail: 'Repair was written off as SOURCE_WORKFLOW_SUPERSEDED_NOT_REPAIR_VERIFIED — a workflow supersession recorded as a repair verdict, which the supersession-immunity law forbids.',
    });
  }

  if (typeof repair.error_code === 'string') {
    const loopPrefix = PLANNER_LOOP_PREFIXES.find((p) => repair.error_code.startsWith(p));
    if (loopPrefix) {
      deviations.push({
        code: 'PLANNER_LOOP',
        detail: `Planner failure family ${loopPrefix.replace('PARIS_PATCH_FAILED: ', '')}: the planner circled instead of patching.`,
      });
    }
  }

  const signed = (compliance ?? []).filter((row) => row.action === 'zora.verdict_signed');
  if (repair.status === 'verified' && signed.length === 0) {
    deviations.push({
      code: 'VERIFIED_WITHOUT_CERTIFICATE',
      detail: "Repair reads 'verified' but compliance_events holds no zora.verdict_signed row for it: closure without ZORA's signature.",
    });
  }
  if (repair.status === 'failed' && signed.length > 0) {
    deviations.push({
      code: 'SIGNED_BUT_MARKED_FAILED',
      detail: `ZORA signed a verdict for this repair (${signed[0].created_at}) but the repair row reads 'failed' (${repair.error_code ?? 'no error code'}): the record contradicts the signed journey.`,
    });
  }

  if (ACTIVE_STATUSES.has(repair.status)) {
    const updatedMs = Date.parse(repair.updated_at ?? '');
    if (!Number.isNaN(updatedMs) && now.getTime() - updatedMs > SUPERVISOR_STALL_AFTER_MS) {
      deviations.push({
        code: 'STALLED',
        detail: `Repair has sat in active status '${repair.status}' untouched since ${repair.updated_at} (>6h).`,
      });
    }
  }

  const verdict = deviations.length === 0 ? 'conforming' : 'deviation';
  const stateKey = stateKeyOf({
    status: repair.status,
    errorCode: repair.error_code ?? null,
    owner,
    deviations: deviations.map((d) => d.code).sort(),
    phases,
    signedCount: signed.length,
  });

  return {
    repairId: repair.id,
    verdict,
    deviations,
    owner,
    ownerSource,
    repairStatus: repair.status,
    phases,
    signedCount: signed.length,
    stateKey,
    checkedAt: now.toISOString(),
  };
}

/**
 * Run one supervision sweep over the ledger. Reads the supervision
 * set (repairs updated inside the window, plus every repair holding
 * a signed compliance row), evaluates each, and records verdicts
 * whose state changed since the last recorded supervisor verdict.
 * Per-repair failure isolation: one repair's failure is counted,
 * never fatal to the sweep. Never mutates a repair row.
 */
export async function runJourneySupervisor(db, { now = new Date(), windowMs = SUPERVISOR_WINDOW_MS, limit = 600 } = {}) {
  const since = new Date(now.getTime() - windowMs).toISOString();

  const { data: signedRows, error: signedError } = await db
    .from('compliance_events')
    .select('action,details,created_at')
    .eq('action', 'zora.verdict_signed')
    .limit(1000);
  if (signedError) throw new Error(`SUPERVISOR_COMPLIANCE_READ_FAILED: ${signedError.message}`);
  const complianceByRepair = new Map();
  for (const row of signedRows ?? []) {
    const repairId = row?.details?.repairId;
    if (typeof repairId !== 'string') continue;
    if (!complianceByRepair.has(repairId)) complianceByRepair.set(repairId, []);
    complianceByRepair.get(repairId).push(row);
  }

  const { data: recent, error: recentError } = await db
    .from('paris_code_repairs')
    .select('id,status,error_code,owner_agent,release_sha,verification,created_at,updated_at')
    .gt('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(limit);
  if (recentError) throw new Error(`SUPERVISOR_REPAIR_READ_FAILED: ${recentError.message}`);

  const repairsById = new Map((recent ?? []).map((r) => [r.id, r]));
  const missingSignedIds = [...complianceByRepair.keys()].filter((id) => !repairsById.has(id));
  if (missingSignedIds.length > 0) {
    const { data: extra, error: extraError } = await db
      .from('paris_code_repairs')
      .select('id,status,error_code,owner_agent,release_sha,verification,created_at,updated_at')
      .in('id', missingSignedIds);
    if (extraError) throw new Error(`SUPERVISOR_REPAIR_READ_FAILED: ${extraError.message}`);
    for (const row of extra ?? []) repairsById.set(row.id, row);
  }

  const summary = {
    checked: 0,
    conforming: 0,
    deviations: 0,
    written: 0,
    unchanged: 0,
    errors: [],
    verdicts: [],
  };

  for (const repair of repairsById.values()) {
    try {
      const { data: eventRows, error: eventsError } = await db.rpc('read_paris_repair_events', {
        p_repair_id: repair.id,
        p_limit: 500,
      });
      if (eventsError) throw new Error(`SUPERVISOR_EVENTS_READ_FAILED: ${eventsError.message}`);
      const events = Array.isArray(eventRows) ? eventRows : [];

      const { data: phaseJobs, error: phaseError } = await db
        .from('paris_repair_phase_jobs')
        .select('phase,status')
        .eq('repair_id', repair.id)
        .limit(500);
      if (phaseError) throw new Error(`SUPERVISOR_PHASE_READ_FAILED: ${phaseError.message}`);

      const evaluation = evaluateJourneySupervision({
        repair,
        events,
        phaseJobs: phaseJobs ?? [],
        compliance: complianceByRepair.get(repair.id) ?? [],
        now,
      });
      summary.checked += 1;
      if (evaluation.verdict === 'conforming') summary.conforming += 1;
      else summary.deviations += 1;
      summary.verdicts.push(evaluation);

      const priorVerdicts = events.filter((e) => e.event === SUPERVISOR_EVENT);
      const latestPrior = priorVerdicts[priorVerdicts.length - 1];
      if (latestPrior?.payload?.state_key === evaluation.stateKey) {
        summary.unchanged += 1;
        continue;
      }

      const { error: writeError } = await db.rpc('record_paris_repair_event', {
        p_repair_id: repair.id,
        p_actor: SUPERVISOR_ACTOR,
        p_role: SUPERVISOR_ROLE,
        p_event: SUPERVISOR_EVENT,
        p_payload: {
          verdict: evaluation.verdict,
          deviations: evaluation.deviations,
          owner: evaluation.owner,
          owner_source: evaluation.ownerSource,
          repair_status: evaluation.repairStatus,
          phases: evaluation.phases,
          signed_count: evaluation.signedCount,
          state_key: evaluation.stateKey,
          checked_at: evaluation.checkedAt,
          supervisor: 'journey-supervisor/v1',
        },
      });
      if (writeError) throw new Error(`SUPERVISOR_VERDICT_WRITE_FAILED: ${writeError.message}`);
      summary.written += 1;

      if (evaluation.verdict === 'deviation') {
        const day = now.toISOString().slice(0, 10);
        const codes = evaluation.deviations.map((d) => d.code).join(', ');
        const { error: notifyError } = await db.from('notifications').upsert(
          {
            // notifications.type is a closed vocabulary (check
            // constraint); the supervisor kind rides in metadata.
            type: 'alert',
            title: `Journey supervisor: repair ${repair.id.slice(0, 8)} deviates (${codes})`,
            message:
              `The journey supervisor recorded a deviation verdict for repair ${repair.id} in status '${repair.status}': ` +
              evaluation.deviations.map((d) => `${d.code} — ${d.detail}`).join(' '),
            metadata: { kind: 'supervisor_deviation', repair_id: repair.id, day, codes: evaluation.deviations.map((d) => d.code) },
            idempotency_key: `supervisor-deviation:${repair.id}:${day}`,
          },
          { onConflict: 'idempotency_key', ignoreDuplicates: true },
        );
        if (notifyError) summary.errors.push({ repairId: repair.id, stage: 'notify', message: notifyError.message });
      }
    } catch (error) {
      summary.errors.push({
        repairId: repair.id,
        stage: 'supervise',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return summary;
}
