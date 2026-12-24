/**
 * lib/ai/paris/machinery-gaps.ts
 *
 * The machinery-gap loop (owner self-healing doctrine, Dec 24, 2026):
 * "If we're hitting walls and we don't have the machinery, then PARIS
 * needs to automatically build out the machinery that stops the wall.
 * That's called self-healing."
 *
 * The disease this closes: a worker, planner, or consumer hits a
 * refusal whose real class is "the machinery for this is missing,
 * unwired, or rejects this shape" — and the refusal only fails the
 * work item in front of it. One wall stopping 52 repairs read as 52
 * separate blocked rows; 24 Studio acquisition runs sat in 'planning'
 * with zero steps and zero tasks because nothing in the platform
 * dispatches worker-created runs; a budget configure leg failed for
 * weeks because the subscription it needed did not exist and the leg
 * held no authority to create it. Each was discovered by a human
 * census, days late.
 *
 * The loop, wired as a stage of the same 5-minute agent-queue drain
 * as the feed watchdog and the anti-queue watcher:
 *
 *   DETECT — a refusal carrying a machinery-wall signature is filed as
 *     a machinery-gap record (public.paris_machinery_gaps) with the
 *     wall's full evidence — refusing component, gate/reason, and the
 *     blocked work's ids — instead of only failing the work item.
 *     Filing happens two ways: call sites that catch a refusal hand it
 *     to recordMachineryGap (the repair tick does this for course
 *     dependency dispositions), and the drain watch censuses the two
 *     wall shapes that leave no refusal to catch (undispatched runs;
 *     dependency-blocked repairs whose source error is a planner
 *     rejection).
 *   CLASSIFY — the gap's fingerprint is wall class + refusing
 *     component + gate, so one wall reads as ONE gap with N
 *     dependents (blocked_count), never N mysteries. Dependents merge
 *     by (kind, id); re-detection of the same wall refreshes the same
 *     row.
 *   BUILD — a new gap becomes a first-class build item in the PARIS
 *     repair queue via enqueueParisRepair, with the wall's evidence
 *     as its brief (buildMachineryBrief). PARIS's code engineer drafts
 *     the missing machinery — planner path, dispatcher, writer,
 *     provisioner, contract fix — as code + tests, exactly like any
 *     other repair.
 *   GATE — the build lands through the same no-PR regime as every
 *     repair (straight to main; PARIS post-landing verification with
 *     release-SHA evidence). The gap then RE-TESTS THE WALL: each
 *     dependent's real state is re-read, and the gap closes only when
 *     every dependent has MOVED — left the state the wall held it in.
 *     A landed build whose wall still holds its dependents leaves the
 *     gap in 'verifying', visible on the heartbeat, never closed on
 *     the build's say-so.
 *   SAFETY — the loop never grants itself new external authority.
 *     Permission-class walls route to the permission-map/self-grant
 *     regime (credentials the platform already holds); a wall beyond
 *     held authority becomes ONE named setup item (status
 *     'setup_item', one idempotent notification), never a build item
 *     and never a retry loop. And the loop never fabricates evidence
 *     to get past a wall: closure reads the dependents' real rows —
 *     the license-evidence rule stands above the loop.
 *
 * Heartbeat: PARIS's ai_agents record (metadata.machinery_gaps) —
 * when the watch ran, the open gaps by class, closures, setup items.
 * Healed gaps are ledger-only (the regime's rule); only a setup item
 * ever notifies, and only once.
 */

import { logger } from '@/lib/logger';

export const MACHINERY_WALL_CLASSES = [
  'planner_gate_rejection',
  'undispatched_run_type',
  'provision_authority_missing',
  'record_path_unwritten',
  'contract_mismatch',
  'permission_beyond_held_authority',
] as const;
export type MachineryWallClass = (typeof MACHINERY_WALL_CLASSES)[number];

export const MACHINERY_GAP_OPEN_STATUSES = [
  'detected',
  'build_queued',
  'building',
  'landed',
  'verifying',
  'setup_item',
] as const;

/** A worker-created Studio run still sitting undispatched this long
 * is a wall, not a queue: every legitimate drain cadence is 5 minutes. */
export const UNDISPATCHED_RUN_AFTER_MS = 30 * 60 * 1000;
/** Re-detection of an unchanged wall refreshes its row at most this
 * often, so a hot tick cannot churn the ledger. */
export const GAP_REFRESH_GUARD_MS = 6 * 60 * 60 * 1000;

export interface BlockedWorkRef {
  kind: string;
  id: string;
  label?: string;
}

export interface MachineryRefusal {
  /** The component that refused: planner, dispatcher, provisioner,
   * writer, consumer — a stable name, part of the wall's identity. */
  component: string;
  /** The refusal's own code, when it carries one (e.g.
   * 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED'). */
  code?: string;
  /** The refusal's message text, when that is all it carries. */
  message?: string;
  /** Full wall evidence for the record and the build brief. */
  evidence?: Record<string, unknown>;
  /** The work items this wall is holding. */
  blockedWork?: BlockedWorkRef[];
  /** The call site's own classification, when it already knows the
   * wall class — the pattern classifier is the fallback, never an
   * override of a caller that knows. */
  wallClass?: MachineryWallClass;
  /** Set by a call site that has established the fix needs authority
   * the platform does not hold (a credential that does not exist in
   * any store, a UI-only creation). Routes the gap to the one named
   * setup item instead of the build queue. */
  authorityBeyondHeld?: boolean;
  /** For a beyond-authority wall: the single named owner action. */
  setupAction?: string;
}

export interface MachineryClassification {
  wallClass: MachineryWallClass;
  gate: string;
}

const slug = (value: string): string =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'unknown';

/**
 * The wall taxonomy, as patterns over the refusal's code + message +
 * component. Deliberately narrow: a refusal that matches nothing is an
 * ordinary failure and returns null — the loop files walls, not every
 * error in the platform. Order matters: beyond-held authority is
 * checked before provision-authority so a wall that needs a credential
 * nobody holds is never misread as a provisioner the loop should build
 * its way around.
 */
export function classifyMachineryRefusal(
  refusal: MachineryRefusal,
): MachineryClassification | null {
  const code = (refusal.code ?? '').trim();
  const text = `${code} ${refusal.message ?? ''} ${refusal.component}`;
  const gate = (code || refusal.message || refusal.component).trim().slice(0, 200);

  if (refusal.wallClass) return { wallClass: refusal.wallClass, gate };
  if (refusal.authorityBeyondHeld || /AUTHORITY_BEYOND_HELD|UI_ONLY_CREATION|CREDENTIAL_NOT_HELD|SETUP_REQUIRED/i.test(text)) {
    return { wallClass: 'permission_beyond_held_authority', gate };
  }
  if (/SOURCE_REVISION_REQUIRED|PLANNER_GATE|PLAN_GATE_REJECT|SOURCE_POOL_REJECT/i.test(text)) {
    return { wallClass: 'planner_gate_rejection', gate };
  }
  if (/PROVISION_AUTHORITY_MISSING|CONFIGURE_AUTHORITY_MISSING/i.test(text)
    || (/(HTTP_)?403|PERMISSION_DENIED/i.test(text) && /provision|configure|subscription|pubsub|budgets/i.test(text))) {
    return { wallClass: 'provision_authority_missing', gate };
  }
  if (/RECORD_NOT_WRITTEN|SYNC_RECORD_MISSING|EXPECTED_RECORD_ABSENT|RECORD_PATH_UNWRITTEN/i.test(text)) {
    return { wallClass: 'record_path_unwritten', gate };
  }
  if (/CONTRACT_FIELD_MISSING|VERSION_FIELD_MISMATCH|FIELD_NOT_EMITTED/i.test(text)
    || (/no such field|field .* not (emitted|present|returned)/i.test(text) && /version|contract/i.test(text))) {
    return { wallClass: 'contract_mismatch', gate };
  }
  if (/RUN_NEVER_DISPATCHED|NO_DISPATCHER|RUN_NEVER_CLAIMED|UNDISPATCHED/i.test(text)) {
    return { wallClass: 'undispatched_run_type', gate };
  }
  return null;
}

/** One wall = one fingerprint, however many work items it stops. */
export function machineryGapFingerprint(
  classification: MachineryClassification,
  component: string,
): string {
  return `machinery:${classification.wallClass}:${slug(component)}:${slug(classification.gate)}`;
}

const BRIEF_SHAPE: Record<MachineryWallClass, string> = {
  planner_gate_rejection:
    'Extend the refusing planner with a path that admits this shape, preserving every existing gate for the shapes it was designed for. The new path must keep the planner\'s integrity invariants (archive before replace; no silent overwrite) and carry tests for: this shape admitted, a mutating diff still refused, a removing diff still refused, the original shapes unchanged.',
  undispatched_run_type:
    'Build the missing dispatcher: a drain-stage consumer that claims runs of this type and materializes them into the execution graph the platform already has (steps and/or bound tasks), so no run type depends on a human opening a page. It must be idempotent per run and bounded per pass.',
  provision_authority_missing:
    'Build the self-provisioning path: the component detects the missing resource and provisions it through the narrowest held authority (a dedicated, narrowly-scoped identity where the architecture supports one — never broadened authority on a general deploy identity), then retries. A still-missing resource after provisioning is a healed-event log line, not a standing error.',
  record_path_unwritten:
    'Fix the writer: the successful operation must record its success on the surface the rest of the platform reads, in the same flow that performs the operation. Never backfill a synthetic record — the fix is the recording path, proven by a fresh real operation writing its row.',
  contract_mismatch:
    'Reconcile the contract at one source: the consumer reads a field/shape the producer does not emit. Fix the producer or the consumer so both read from the same emitted shape, and add a contract test that reads the producer\'s real output shape so the mismatch cannot silently return.',
  permission_beyond_held_authority:
    'NOT A BUILD ITEM. This wall needs authority the platform does not hold; it is recorded as a named setup item for the owner and no machinery is built around it.',
};

/**
 * The build item's brief: the wall's evidence, written for the code
 * engineer that will draft the missing machinery. The closing test is
 * part of the brief — the build is not done when it lands; it is done
 * when the blocked work moves.
 */
export function buildMachineryBrief(input: {
  fingerprint: string;
  wallClass: MachineryWallClass;
  component: string;
  gate: string;
  blockedWork: BlockedWorkRef[];
  evidence?: Record<string, unknown>;
}): string {
  const dependents = input.blockedWork
    .slice(0, 60)
    .map((w) => `- ${w.kind} ${w.id}${w.label ? ` (${w.label})` : ''}`)
    .join('\n');
  return [
    `MACHINERY GAP ${input.fingerprint}`,
    '',
    `Wall class: ${input.wallClass}`,
    `Refusing component: ${input.component}`,
    `Gate / reason: ${input.gate}`,
    `Blocked work depending on this wall: ${input.blockedWork.length}`,
    dependents || '- (dependents recorded on the gap row)',
    '',
    'What to build:',
    BRIEF_SHAPE[input.wallClass],
    '',
    'Wall evidence (verbatim from detection):',
    JSON.stringify(input.evidence ?? {}, null, 2).slice(0, 4000),
    '',
    'Closing test (the gap closes on this, not on the build landing):',
    'After this machinery lands, the machinery-gap watch re-reads every dependent\'s real state. ' +
      'The gap closes only when each blocked work item has moved out of the state this wall held it in. ' +
      'Do not mark dependents moved, do not write their evidence for them, and do not weaken the wall\'s ' +
      'own guards to make the re-test pass — build the machinery the wall is missing.',
  ].join('\n');
}

type GapDb = { from: (table: string) => any };

export interface MachineryGapDeps {
  enqueueRepair?: (input: {
    actorId: string;
    goal: string;
    fingerprint: string;
  }) => Promise<{ id: string }>;
}

export interface MachineryGapRecord {
  id: string;
  fingerprint: string;
  wall_class: MachineryWallClass;
  refusing_component: string;
  gate_or_reason: string;
  blocked_work: BlockedWorkRef[];
  blocked_count: number;
  status: string;
  build_repair_id: string | null;
  evidence: Record<string, unknown>;
  detection_count: number;
  last_detected_at: string;
  [key: string]: unknown;
}

const mergeBlockedWork = (
  existing: BlockedWorkRef[],
  incoming: BlockedWorkRef[],
): BlockedWorkRef[] => {
  const byKey = new Map<string, BlockedWorkRef>();
  for (const w of [...existing, ...incoming]) {
    if (w && typeof w.kind === 'string' && typeof w.id === 'string') {
      byKey.set(`${w.kind}:${w.id}`, w);
    }
  }
  return [...byKey.values()];
};

async function defaultEnqueueRepair(input: {
  actorId: string;
  goal: string;
  fingerprint: string;
}): Promise<{ id: string }> {
  const { enqueueParisRepair } = await import('@/lib/ai/runtime/code-repair');
  return enqueueParisRepair(input);
}

/**
 * DETECT + CLASSIFY + BUILD for one refusal. Returns null when the
 * refusal is not a machinery wall (an ordinary failure — the caller
 * handles it exactly as before; the loop files walls, not errors).
 * Idempotent per wall: the same wall re-detected refreshes its one
 * row, merges dependents, and never enqueues a second build item.
 */
export async function recordMachineryGap(
  db: GapDb,
  refusal: MachineryRefusal,
  now: Date = new Date(),
  deps: MachineryGapDeps = {},
): Promise<
  | { recorded: false; reason: 'not_a_machinery_wall' }
  | {
      recorded: true;
      gapId: string;
      fingerprint: string;
      status: string;
      buildRepairId: string | null;
      deduped: boolean;
    }
> {
  const classification = classifyMachineryRefusal(refusal);
  if (!classification) return { recorded: false, reason: 'not_a_machinery_wall' };
  const fingerprint = machineryGapFingerprint(classification, refusal.component);
  const incoming = refusal.blockedWork ?? [];
  const beyondHeld = classification.wallClass === 'permission_beyond_held_authority';

  const { data: existingRows, error: readError } = await db
    .from('paris_machinery_gaps')
    .select('*')
    .eq('fingerprint', fingerprint)
    .limit(1);
  if (readError) throw new Error(`MACHINERY_GAP_READ_FAILED: ${readError.message}`);
  const existing = (existingRows?.[0] ?? null) as MachineryGapRecord | null;

  if (existing) {
    const merged = mergeBlockedWork(existing.blocked_work ?? [], incoming);
    const unchanged = merged.length === (existing.blocked_work ?? []).length;
    const lastDetectedMs = Date.parse(existing.last_detected_at);
    const fresh = !Number.isNaN(lastDetectedMs) && now.getTime() - lastDetectedMs <= GAP_REFRESH_GUARD_MS;
    if (unchanged && fresh && existing.status !== 'closed') {
      return {
        recorded: true, gapId: existing.id, fingerprint,
        status: existing.status, buildRepairId: existing.build_repair_id, deduped: true,
      };
    }
    // A closed wall that refuses again has reopened: same row, new cycle.
    const reopened = existing.status === 'closed';
    const { error: updateError } = await db
      .from('paris_machinery_gaps')
      .update({
        blocked_work: merged,
        blocked_count: merged.length,
        evidence: refusal.evidence ?? existing.evidence ?? {},
        last_detected_at: now.toISOString(),
        detection_count: (existing.detection_count ?? 1) + 1,
        ...(reopened ? { status: 'detected', closed_at: null, build_repair_id: null, landed_release_sha: null } : {}),
        updated_at: now.toISOString(),
      })
      .eq('id', existing.id);
    if (updateError) throw new Error(`MACHINERY_GAP_UPDATE_FAILED: ${updateError.message}`);
    if (reopened || (!existing.build_repair_id && existing.status !== 'setup_item')) {
      const built = await ensureBuildItem(db, { ...existing, blocked_work: merged, blocked_count: merged.length }, refusal, now, deps);
      return { recorded: true, gapId: existing.id, fingerprint, status: built.status, buildRepairId: built.buildRepairId, deduped: false };
    }
    return {
      recorded: true, gapId: existing.id, fingerprint,
      status: existing.status, buildRepairId: existing.build_repair_id, deduped: false,
    };
  }

  const merged = mergeBlockedWork([], incoming);
  const insert: Record<string, unknown> = {
    fingerprint,
    wall_class: classification.wallClass,
    refusing_component: refusal.component,
    gate_or_reason: classification.gate,
    evidence: refusal.evidence ?? {},
    blocked_work: merged,
    blocked_count: merged.length,
    detection_count: 1,
    status: beyondHeld ? 'setup_item' : 'detected',
    first_detected_at: now.toISOString(),
    last_detected_at: now.toISOString(),
    ...(beyondHeld
      ? {
          setup_item: {
            action: refusal.setupAction ?? 'Owner setup required: this wall needs authority the platform does not hold.',
            component: refusal.component,
            gate: classification.gate,
            named_at: now.toISOString(),
          },
        }
      : {}),
  };
  const { data: inserted, error: insertError } = await db
    .from('paris_machinery_gaps')
    .insert(insert)
    .select('*')
    .single();
  if (insertError) throw new Error(`MACHINERY_GAP_INSERT_FAILED: ${insertError.message}`);
  const gap = inserted as MachineryGapRecord;

  if (beyondHeld) {
    // The ONE owner-visible surface in the loop: a named setup item,
    // notified once (idempotent on the fingerprint), never retried.
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        type: 'machinery_gap_setup_item',
        title: 'One setup item: a wall needs authority the platform does not hold',
        message:
          `${refusal.component} refused with ${classification.gate}, and clearing it needs authority ` +
          'the platform does not hold in any store, so the self-healing loop will not build around it. ' +
          `Named setup item: ${refusal.setupAction ?? 'see the machinery-gap record'}. ` +
          `Blocked work recorded on the gap: ${merged.length} item(s).`,
        metadata: { agent: 'PARIS', role: 'REPAIR', machinery_gap: fingerprint },
        idempotency_key: `machinery-gap-setup:${fingerprint}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error('[PARIS] failed to record machinery-gap setup item', notifyError);
    return { recorded: true, gapId: gap.id, fingerprint, status: 'setup_item', buildRepairId: null, deduped: false };
  }

  const built = await ensureBuildItem(db, gap, refusal, now, deps);
  return { recorded: true, gapId: gap.id, fingerprint, status: built.status, buildRepairId: built.buildRepairId, deduped: false };
}

/**
 * BUILD: enqueue the gap's build item in the PARIS repair queue (the
 * platform's code-building machinery — the engineer drafts the missing
 * machinery as code + tests and lands it through the no-PR regime).
 * The repair's fingerprint is derived from the gap's, so re-enqueueing
 * returns the same repair instead of duplicating the build.
 */
async function ensureBuildItem(
  db: GapDb,
  gap: MachineryGapRecord,
  refusal: MachineryRefusal,
  now: Date,
  deps: MachineryGapDeps,
): Promise<{ status: string; buildRepairId: string | null }> {
  if (gap.build_repair_id) return { status: gap.status, buildRepairId: gap.build_repair_id };

  const { data: policyRows, error: policyError } = await db
    .from('paris_autopilot_policy')
    .select('actor_id')
    .limit(1);
  if (policyError) throw new Error(`MACHINERY_GAP_POLICY_READ_FAILED: ${policyError.message}`);
  const actorId = policyRows?.[0]?.actor_id as string | undefined;
  if (!actorId) {
    // No autopilot policy actor = no legitimate owner for a repair
    // row. The gap stays 'detected' with the reason on its evidence;
    // the watch retries on its next pass. Never invent an actor.
    const { error: noteError } = await db
      .from('paris_machinery_gaps')
      .update({
        evidence: { ...(gap.evidence ?? {}), enqueue_blocked: 'POLICY_ACTOR_MISSING', at: now.toISOString() },
        updated_at: now.toISOString(),
      })
      .eq('id', gap.id);
    if (noteError) logger.error('[PARIS] machinery gap enqueue note failed', noteError);
    return { status: 'detected', buildRepairId: null };
  }

  const enqueueRepair = deps.enqueueRepair ?? defaultEnqueueRepair;
  const repairFingerprint = `machinery-gap:${gap.fingerprint}`;
  const repair = await enqueueRepair({
    actorId,
    goal: buildMachineryBrief({
      fingerprint: gap.fingerprint,
      wallClass: gap.wall_class,
      component: gap.refusing_component,
      gate: gap.gate_or_reason,
      blockedWork: gap.blocked_work ?? [],
      evidence: { ...(gap.evidence ?? {}), ...(refusal.evidence ?? {}) },
    }),
    fingerprint: repairFingerprint,
  });

  const { error: linkError } = await db
    .from('paris_machinery_gaps')
    .update({
      build_repair_id: repair.id,
      build_repair_fingerprint: repairFingerprint,
      status: 'build_queued',
      updated_at: now.toISOString(),
    })
    .eq('id', gap.id);
  if (linkError) throw new Error(`MACHINERY_GAP_BUILD_LINK_FAILED: ${linkError.message}`);
  return { status: 'build_queued', buildRepairId: repair.id };
}

export interface MachineryGapWatchSummary {
  censusFiled: string[];
  advanced: Array<{ fingerprint: string; from: string; to: string }>;
  closed: string[];
  openGaps: number;
  byClass: Partial<Record<MachineryWallClass, number>>;
  setupItems: string[];
  checkedAt: string;
}

/**
 * Dependent probers — the wall's re-test. A dependent has MOVED when
 * its real row no longer sits in the state the wall held it in.
 * Kinds without a prober return null (unprobeable): the gap stays in
 * 'verifying' rather than closing on no evidence.
 */
async function probeDependent(
  db: GapDb,
  gap: MachineryGapRecord,
  dependent: BlockedWorkRef,
): Promise<boolean | null> {
  if (dependent.kind === 'repair') {
    const { data, error } = await db
      .from('paris_code_repairs')
      .select('status,error_code')
      .eq('id', dependent.id)
      .limit(1);
    if (error || !data?.[0]) return null;
    const row = data[0] as { status: string; error_code: string | null };
    if (gap.wall_class === 'planner_gate_rejection') {
      return !(
        (row.status === 'blocked' || row.status === 'queued')
        && row.error_code === 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED'
      );
    }
    return row.status !== 'blocked' && row.status !== 'queued';
  }
  if (dependent.kind === 'studio_run') {
    const { data, error } = await db
      .from('studio_runs')
      .select('status')
      .eq('id', dependent.id)
      .limit(1);
    if (error || !data?.[0]) return null;
    if ((data[0] as { status: string }).status !== 'planning') return true;
    const { data: steps } = await db
      .from('studio_run_steps')
      .select('id')
      .eq('run_id', dependent.id)
      .limit(1);
    if (steps?.length) return true;
    const { data: tasks } = await db
      .from('ai_tasks')
      .select('id')
      .eq('studio_run_id', dependent.id)
      .limit(1);
    return Boolean(tasks?.length);
  }
  return null;
}

/**
 * The drain watch: census the refusal-less wall shapes, advance every
 * open gap's lifecycle, re-test landed walls against their dependents'
 * real state, and record the heartbeat. One pass is bounded; per-gap
 * failures are logged and never strand the other gaps.
 */
export async function runMachineryGapWatch(
  db: GapDb,
  now: Date = new Date(),
  deps: MachineryGapDeps = {},
): Promise<MachineryGapWatchSummary & { recorded: boolean }> {
  const summary: MachineryGapWatchSummary = {
    censusFiled: [],
    advanced: [],
    closed: [],
    openGaps: 0,
    byClass: {},
    setupItems: [],
    checkedAt: now.toISOString(),
  };

  // --- CENSUS (a): dependency-blocked repairs whose source error is a
  // planner rejection. The refusal happened inside the builder worker;
  // no call site ever sees it as an exception, so the watch reads it
  // from the source jobs directly.
  try {
    const { data: held } = await db
      .from('paris_code_repairs')
      .select('id,source_job_id')
      .in('status', ['blocked', 'queued'])
      .eq('error_code', 'SOURCE_DEPENDENCY_EVIDENCE_REQUIRED')
      .not('source_job_id', 'is', null)
      .limit(200);
    const sourceIds = [...new Set((held ?? []).map((r: any) => r.source_job_id as string))];
    if (sourceIds.length) {
      const { data: jobs } = await db
        .from('ultimate_build_jobs')
        .select('id,last_error')
        .in('id', sourceIds)
        .limit(500);
      const plannerHeld = new Set(
        (jobs ?? [])
          .filter((j: any) => /SOURCE_REVISION_REQUIRED/i.test(String(j.last_error ?? '')))
          .map((j: any) => j.id as string),
      );
      const dependents = (held ?? [])
        .filter((r: any) => plannerHeld.has(r.source_job_id))
        .map((r: any) => ({ kind: 'repair', id: r.id as string }));
      if (dependents.length) {
        const filed = await recordMachineryGap(db, {
          component: 'planDraftSourceReconciliation',
          code: 'ULTIMATE_AUTOPILOT_SOURCE_REVISION_REQUIRED',
          evidence: {
            census: 'watch: paris_code_repairs held at SOURCE_DEPENDENCY_EVIDENCE_REQUIRED whose ultimate_build_jobs source carries the planner rejection',
            dependent_count: dependents.length,
          },
          blockedWork: dependents,
        }, now, deps);
        if (filed.recorded) summary.censusFiled.push(filed.fingerprint);
      }
    }
  } catch (error) {
    logger.error('[PARIS] machinery gap census (planner) failed', error);
  }

  // --- CENSUS (b): worker-created Studio runs nothing dispatches.
  // A run created directly by a worker (acquisition context, no plan
  // checkpoint) is invisible to the step drain by design and to every
  // ai_tasks drain by construction — the only path to execution was a
  // human opening its browser URL. Still planning, step-less and
  // task-less past the threshold, it is a wall dependent.
  try {
    const cutoff = new Date(now.getTime() - UNDISPATCHED_RUN_AFTER_MS).toISOString();
    const { data: runs } = await db
      .from('studio_runs')
      .select('id,context,created_at')
      .eq('status', 'planning')
      .lt('created_at', cutoff)
      .not('context->>acquisition_mode', 'is', null)
      .limit(50);
    const dependents: BlockedWorkRef[] = [];
    for (const run of (runs ?? []) as Array<{ id: string }>) {
      const { data: steps } = await db
        .from('studio_run_steps')
        .select('id')
        .eq('run_id', run.id)
        .limit(1);
      if (steps?.length) continue;
      const { data: tasks } = await db
        .from('ai_tasks')
        .select('id')
        .eq('studio_run_id', run.id)
        .limit(1);
      if (tasks?.length) continue;
      dependents.push({ kind: 'studio_run', id: run.id });
    }
    if (dependents.length) {
      const filed = await recordMachineryGap(db, {
        component: 'studio-run dispatch',
        code: 'RUN_NEVER_DISPATCHED',
        evidence: {
          census: 'watch: studio_runs in planning past threshold with acquisition context, zero steps, zero linked ai_tasks',
          dependent_count: dependents.length,
        },
        blockedWork: dependents,
      }, now, deps);
      if (filed.recorded) summary.censusFiled.push(filed.fingerprint);
    }
  } catch (error) {
    logger.error('[PARIS] machinery gap census (studio) failed', error);
  }

  // --- LIFECYCLE + RE-TEST for every open gap.
  const { data: openRows, error: openError } = await db
    .from('paris_machinery_gaps')
    .select('*')
    .in('status', [...MACHINERY_GAP_OPEN_STATUSES])
    .order('first_detected_at', { ascending: true })
    .limit(100);
  if (openError) throw new Error(`MACHINERY_GAP_WATCH_READ_FAILED: ${openError.message}`);

  for (const row of (openRows ?? []) as MachineryGapRecord[]) {
    try {
      if (row.status === 'setup_item') {
        summary.setupItems.push(row.fingerprint);
        continue;
      }
      let gap = row;

      if (!gap.build_repair_id && gap.status === 'detected') {
        const built = await ensureBuildItem(db, gap, { component: gap.refusing_component }, now, deps);
        if (built.buildRepairId) {
          summary.advanced.push({ fingerprint: gap.fingerprint, from: 'detected', to: built.status });
          gap = { ...gap, status: built.status, build_repair_id: built.buildRepairId };
        }
      }

      if (gap.build_repair_id && ['build_queued', 'building', 'landed', 'verifying'].includes(gap.status)) {
        const { data: repairRows } = await db
          .from('paris_code_repairs')
          .select('status,release_sha')
          .eq('id', gap.build_repair_id)
          .limit(1);
        const repair = repairRows?.[0] as { status: string; release_sha: string | null } | undefined;
        if (repair) {
          if (repair.status === 'failed') {
            // The build item died terminally: the wall still stands.
            // Recycle the gap to 'detected' so the next pass files a
            // fresh build generation — the wall is never abandoned
            // because one build attempt failed.
            await db.from('paris_machinery_gaps').update({
              status: 'detected',
              build_repair_id: null,
              build_repair_fingerprint: null,
              landed_release_sha: null,
              evidence: { ...(gap.evidence ?? {}), last_build_outcome: 'build_repair_failed', at: now.toISOString() },
              updated_at: now.toISOString(),
            }).eq('id', gap.id);
            summary.advanced.push({ fingerprint: gap.fingerprint, from: gap.status, to: 'detected' });
            continue;
          }
          if (['dispatched', 'patching', 'validating', 'deploying', 'verifying'].includes(repair.status)
            && gap.status === 'build_queued') {
            await db.from('paris_machinery_gaps').update({ status: 'building', updated_at: now.toISOString() }).eq('id', gap.id);
            summary.advanced.push({ fingerprint: gap.fingerprint, from: 'build_queued', to: 'building' });
            gap = { ...gap, status: 'building' };
          }
          if (repair.status === 'verified' && gap.status !== 'landed' && gap.status !== 'verifying') {
            await db.from('paris_machinery_gaps').update({
              status: 'landed',
              landed_release_sha: repair.release_sha ?? null,
              updated_at: now.toISOString(),
            }).eq('id', gap.id);
            summary.advanced.push({ fingerprint: gap.fingerprint, from: gap.status, to: 'landed' });
            gap = { ...gap, status: 'landed', landed_release_sha: repair.release_sha ?? null };
          }
        }
      }

      if (gap.status === 'landed' || gap.status === 'verifying') {
        // GATE: re-test the wall itself. The build landing is not the
        // proof — the blocked work moving is.
        const dependents = gap.blocked_work ?? [];
        const remaining: BlockedWorkRef[] = [];
        let unprobeable = 0;
        for (const dependent of dependents) {
          const moved = await probeDependent(db, gap, dependent);
          if (moved === null) unprobeable += 1;
          if (moved !== true) remaining.push(dependent);
        }
        const allMoved = dependents.length > 0 && remaining.length === 0;
        const retest = {
          at: now.toISOString(),
          dependents: dependents.length,
          moved: dependents.length - remaining.length,
          remaining: remaining.length,
          unprobeable,
          landed_release_sha: gap.landed_release_sha ?? null,
        };
        if (allMoved) {
          await db.from('paris_machinery_gaps').update({
            status: 'closed',
            blocked_work: [],
            blocked_count: 0,
            retest,
            closed_at: now.toISOString(),
            updated_at: now.toISOString(),
          }).eq('id', gap.id);
          summary.closed.push(gap.fingerprint);
          summary.advanced.push({ fingerprint: gap.fingerprint, from: gap.status, to: 'closed' });
        } else {
          await db.from('paris_machinery_gaps').update({
            status: 'verifying',
            blocked_work: remaining,
            blocked_count: remaining.length,
            retest,
            updated_at: now.toISOString(),
          }).eq('id', gap.id);
          if (gap.status === 'landed') {
            summary.advanced.push({ fingerprint: gap.fingerprint, from: 'landed', to: 'verifying' });
          }
        }
      }
    } catch (error) {
      logger.error('[PARIS] machinery gap watch: gap pass failed', error);
    }
  }

  const { data: stillOpen } = await db
    .from('paris_machinery_gaps')
    .select('fingerprint,wall_class,status')
    .in('status', [...MACHINERY_GAP_OPEN_STATUSES])
    .limit(1000);
  summary.openGaps = (stillOpen ?? []).length;
  for (const row of (stillOpen ?? []) as Array<{ wall_class: MachineryWallClass; status: string; fingerprint: string }>) {
    summary.byClass[row.wall_class] = (summary.byClass[row.wall_class] ?? 0) + 1;
    if (row.status === 'setup_item' && !summary.setupItems.includes(row.fingerprint)) {
      summary.setupItems.push(row.fingerprint);
    }
  }

  // Heartbeat on PARIS's record — the ledger surface the owner reads.
  let recorded = false;
  const { data: agent, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', 'paris')
    .maybeSingle();
  if (agentError) throw new Error(`MACHINERY_GAP_AGENT_READ_FAILED: ${agentError.message}`);
  if (agent) {
    const { count: closedTotal } = await db
      .from('paris_machinery_gaps')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'closed');
    const heartbeat = {
      last_watch_at: now.toISOString(),
      open_gaps: summary.openGaps,
      by_class: summary.byClass,
      closed_total: closedTotal ?? 0,
      setup_items: summary.setupItems,
      last_census_filed: summary.censusFiled,
      last_closed: summary.closed,
    };
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: { ...(agent.metadata ?? {}), machinery_gaps: heartbeat },
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`MACHINERY_GAP_HEARTBEAT_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
  } else {
    logger.error('[PARIS] machinery gaps: no ai_agents row with slug=paris — heartbeat not recorded');
  }

  return { ...summary, recorded };
}
