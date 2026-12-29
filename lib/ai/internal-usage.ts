import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { computeActualCostMicros } from './model-rate-card';
import type { ProviderUsage } from './paid-inference-gateway';

/**
 * Internal usage control (owner rules, Dec 29, 2026, 12:01–12:03 AM
 * ET): the platform's model is for the system's work. A person
 * using the model through the dashboards and internal surfaces —
 * model use that is NOT a metered customer job — is bound two ways:
 *
 * 1. PURPOSE BINDING. Every internal invocation must be attached
 *    to a system work object (a job, course, student record,
 *    repair, ticket, or named feature flow) and carry that object's
 *    id. An internal call with no work object is REFUSED and the
 *    refusal is recorded. The model is reachable only through the
 *    system's own task doors — there is no raw endpoint and no
 *    open playground surface. Outputs land attached to their work
 *    object in the system record (the event rows below, plus the
 *    work object's own record wherever the surface writes one).
 *    The one sanctioned door to the outside is the
 *    virtual-assistant lookup (lib/ai/internal-lookup.ts): filed
 *    against a work object with a stated purpose, executed as a
 *    bounded task, logged end to end, and counted here.
 *
 * 2. PER-PERSON QUOTA. Each person gets a bounded daily allowance
 *    of internal calls and internal model cost. Hitting the cap
 *    stops further internal calls with a VISIBLE notice (the
 *    notices below are returned to the surface, never a silent
 *    failure) and the hit is recorded.
 *
 * Who this does NOT bind:
 * - Customer jobs. They are governed by credits and plans (and the
 *   subscription GPU gate in lib/invicta/compute-tier.ts) — never
 *   double-governed by this quota.
 * - PARIS crew automation. The crew is the house-operations lane
 *   (OWNED_MODEL_LANES in lib/ai/providers/owned-model-config.mjs)
 *   — the website's own engine, not a person's dashboard use. A
 *   human driving the model by hand through an internal surface
 *   is what this module binds; the crew's automated work carries
 *   its own repair ids and never resolves a person here.
 *
 * Caps are per-person adjustable by the owner on the admin side
 * (internal_usage_limits, written through
 * apps/admin/app/api/admin/internal-usage) — no code change. The
 * defaults below are PLATFORM STARTING POINTS (Dec 29, 2026),
 * sized generously for real system work; they are not the owner's
 * policy, and the owner can tighten or loosen them per person.
 */
export const INTERNAL_USAGE_DEFAULTS = {
  /** Internal model invocations per person per day. */
  dailyCallCap: 300,
  /** Internal model cost per person per day, in micros ($5.00). */
  dailyCostCapMicros: 5_000_000,
} as const;

export const INTERNAL_USAGE_TIME_ZONE = 'America/New_York';

export const INTERNAL_WORK_OBJECT_KINDS = [
  'job',
  'course',
  'student',
  'repair',
  'ticket',
  'feature',
  'lookup',
] as const;

export type InternalWorkObjectKind = (typeof INTERNAL_WORK_OBJECT_KINDS)[number];

export interface InternalWorkObject {
  kind: InternalWorkObjectKind;
  id: string;
}

export function validateInternalWorkObject(value: unknown): InternalWorkObject | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as { kind?: unknown; id?: unknown };
  if (
    typeof record.kind !== 'string' ||
    !(INTERNAL_WORK_OBJECT_KINDS as readonly string[]).includes(record.kind)
  ) {
    return null;
  }
  if (typeof record.id !== 'string' || !record.id.trim() || record.id.length > 200) {
    return null;
  }
  return { kind: record.kind as InternalWorkObjectKind, id: record.id.trim() };
}

/** Visible notice for an unattached internal call — shown to the person, never a silent failure. */
export const INTERNAL_USAGE_UNATTACHED_NOTICE =
  'This needs to be attached to system work first. Open the job, course, student record, repair, or ticket you are working on and ask from there — or file a virtual-assistant lookup against that record. The platform model is not available for unattached use.';

/** Visible notice for a quota hit — shown to the person, never a silent failure. */
export const INTERNAL_USAGE_QUOTA_NOTICE =
  'You have reached your daily internal AI allowance for today. It resets tomorrow, and the account owner can raise your allowance from the admin side. Work you have already done is saved.';

export interface InternalUsageCaps {
  dailyCallCap: number;
  dailyCostCapMicros: number;
  /** True when the owner has set a per-person override row. */
  overridden: boolean;
}

export async function getInternalUsageCaps(
  db: SupabaseClient<any>,
  actorId: string,
): Promise<InternalUsageCaps> {
  const { data } = await db
    .from('internal_usage_limits')
    .select('daily_call_cap, daily_cost_cap_micros')
    .eq('actor_id', actorId)
    .maybeSingle();
  const row = data as { daily_call_cap?: number | null; daily_cost_cap_micros?: number | null } | null;
  if (!row) {
    return { ...INTERNAL_USAGE_DEFAULTS, overridden: false };
  }
  return {
    dailyCallCap:
      typeof row.daily_call_cap === 'number' && row.daily_call_cap > 0
        ? row.daily_call_cap
        : INTERNAL_USAGE_DEFAULTS.dailyCallCap,
    dailyCostCapMicros:
      typeof row.daily_cost_cap_micros === 'number' && row.daily_cost_cap_micros > 0
        ? row.daily_cost_cap_micros
        : INTERNAL_USAGE_DEFAULTS.dailyCostCapMicros,
    overridden: true,
  };
}

/** Start of the current day in the platform time zone, as a Date. */
export function internalUsageDayStart(now = new Date()): Date {
  const eastern = new Intl.DateTimeFormat('en-US', {
    timeZone: INTERNAL_USAGE_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  });
  // Compare wall-clock components as UTC so the server's own zone never
  // enters the calculation. At 00:00 UTC New York is still on the prior
  // evening, with the offset that applies at local midnight even on DST days.
  const wallClock = (date: Date) => {
    const parts = eastern.formatToParts(date);
    const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
    return { date: Date.UTC(get('year'), get('month') - 1, get('day')), hour: get('hour') };
  };
  const midnight = wallClock(now).date;
  const local = wallClock(new Date(midnight));
  const offsetMs = local.date + local.hour * 3_600_000 - midnight;
  return new Date(midnight - offsetMs);
}

export type InternalUsageDecision =
  | { allowed: true; caps: InternalUsageCaps; usedCalls: number; usedCostMicros: number }
  | {
      allowed: false;
      reason: 'refused_unattached' | 'quota_exceeded';
      notice: string;
      caps?: InternalUsageCaps;
      usedCalls?: number;
      usedCostMicros?: number;
    };

/**
 * The enforcement read: binding first, then the person's remaining
 * allowance for today. Refusals are recorded before returning, so
 * the admin view shows quota hits and unattached attempts alike.
 */
export async function checkInternalUsage(
  db: SupabaseClient<any>,
  input: { actorId: string; workObject?: InternalWorkObject | null; operation: string },
): Promise<InternalUsageDecision> {
  if (!input.workObject) {
    await recordInternalUsageEvent(db, {
      actorId: input.actorId,
      workObject: null,
      operation: input.operation,
      decision: 'refused_unattached',
    });
    return { allowed: false, reason: 'refused_unattached', notice: INTERNAL_USAGE_UNATTACHED_NOTICE };
  }

  const caps = await getInternalUsageCaps(db, input.actorId);
  const dayStart = internalUsageDayStart().toISOString();
  const { data } = await db
    .from('internal_usage_events')
    .select('cost_micros')
    .eq('actor_id', input.actorId)
    .gte('created_at', dayStart)
    .in('decision', ['allowed', 'lookup_completed']);
  const rows = (data ?? []) as { cost_micros: number }[];
  const usedCalls = rows.length;
  const usedCostMicros = rows.reduce((sum, row) => sum + (row.cost_micros || 0), 0);

  if (usedCalls >= caps.dailyCallCap || usedCostMicros >= caps.dailyCostCapMicros) {
    await recordInternalUsageEvent(db, {
      actorId: input.actorId,
      workObject: input.workObject,
      operation: input.operation,
      decision: 'quota_exceeded',
      detail: { usedCalls, usedCostMicros, caps },
    });
    return {
      allowed: false,
      reason: 'quota_exceeded',
      notice: INTERNAL_USAGE_QUOTA_NOTICE,
      caps,
      usedCalls,
      usedCostMicros,
    };
  }

  return { allowed: true, caps, usedCalls, usedCostMicros };
}

/**
 * Write one internal-usage event. Best-effort by design: metering
 * never fails the work itself. When a dispatch result's usage is
 * supplied, the actual cost is computed from the rate card — the
 * same honest basis as provider_usage_ledger.
 */
export async function recordInternalUsageEvent(
  db: SupabaseClient<any>,
  input: {
    actorId: string;
    workObject?: InternalWorkObject | null;
    operation: string;
    decision: 'allowed' | 'quota_exceeded' | 'refused_unattached' | 'lookup_completed' | 'lookup_refused';
    usage?: ProviderUsage | null;
    inputUnits?: number;
    outputUnits?: number;
    costMicros?: number;
    detail?: Record<string, unknown>;
  },
): Promise<boolean> {
  try {
    let costMicros = input.costMicros ?? 0;
    let inputUnits = input.inputUnits ?? 0;
    let outputUnits = input.outputUnits ?? 0;
    if (input.usage) {
      inputUnits = input.usage.inputUnits;
      outputUnits = input.usage.outputUnits;
      costMicros =
        computeActualCostMicros({
          provider: input.usage.provider || '',
          model: input.usage.model || '',
          inputTokens: input.usage.inputUnits,
          outputTokens: input.usage.outputUnits,
          latencyMs: 0,
        }) ?? 0;
    }
    const { error } = await db.from('internal_usage_events').insert({
      actor_id: input.actorId,
      work_object_kind: input.workObject?.kind ?? 'unattached',
      work_object_id: input.workObject?.id ?? null,
      operation: input.operation,
      decision: input.decision,
      input_units: Math.max(0, Math.floor(inputUnits || 0)),
      output_units: Math.max(0, Math.floor(outputUnits || 0)),
      cost_micros: Math.max(0, Math.floor(costMicros || 0)),
      detail: input.detail ?? null,
    });
    return !error;
  } catch {
    return false;
  }
}

export interface InternalUsagePersonSummary {
  actorId: string;
  calls: number;
  costMicros: number;
  quotaHits: number;
  refusedUnattached: number;
  lookups: number;
  lastActivityAt: string | null;
  workObjects: { kind: string; id: string | null; calls: number }[];
  caps: InternalUsageCaps;
}

/**
 * The owner's per-person view: who used the model, attached to
 * what work, how much, and when — aggregated from the
 * internal-usage ledger over the trailing window, with each
 * person's caps (override or platform default) beside their use.
 */
export async function getInternalUsageSummary(
  db: SupabaseClient<any>,
  options: { days?: number } = {},
): Promise<InternalUsagePersonSummary[]> {
  const days = Math.min(90, Math.max(1, options.days ?? 7));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { data: eventRows } = await db
    .from('internal_usage_events')
    .select('actor_id, work_object_kind, work_object_id, decision, cost_micros, created_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(10000);
  const { data: limitRows } = await db
    .from('internal_usage_limits')
    .select('actor_id, daily_call_cap, daily_cost_cap_micros');

  const capsByActor = new Map<string, InternalUsageCaps>();
  for (const row of (limitRows ?? []) as {
    actor_id: string;
    daily_call_cap: number | null;
    daily_cost_cap_micros: number | null;
  }[]) {
    capsByActor.set(row.actor_id, {
      dailyCallCap:
        typeof row.daily_call_cap === 'number' && row.daily_call_cap > 0
          ? row.daily_call_cap
          : INTERNAL_USAGE_DEFAULTS.dailyCallCap,
      dailyCostCapMicros:
        typeof row.daily_cost_cap_micros === 'number' && row.daily_cost_cap_micros > 0
          ? row.daily_cost_cap_micros
          : INTERNAL_USAGE_DEFAULTS.dailyCostCapMicros,
      overridden: true,
    });
  }

  const byActor = new Map<string, InternalUsagePersonSummary>();
  const workObjectKey = (kind: string, id: string | null) => `${kind}:${id ?? ''}`;
  for (const row of (eventRows ?? []) as {
    actor_id: string;
    work_object_kind: string;
    work_object_id: string | null;
    decision: string;
    cost_micros: number;
    created_at: string;
  }[]) {
    let summary = byActor.get(row.actor_id);
    if (!summary) {
      summary = {
        actorId: row.actor_id,
        calls: 0,
        costMicros: 0,
        quotaHits: 0,
        refusedUnattached: 0,
        lookups: 0,
        lastActivityAt: null,
        workObjects: [],
        caps: capsByActor.get(row.actor_id) ?? { ...INTERNAL_USAGE_DEFAULTS, overridden: false },
      };
      byActor.set(row.actor_id, summary);
    }
    if (!summary.lastActivityAt || row.created_at > summary.lastActivityAt) {
      summary.lastActivityAt = row.created_at;
    }
    if (row.decision === 'allowed' || row.decision === 'lookup_completed') {
      summary.calls += 1;
      summary.costMicros += row.cost_micros || 0;
      if (row.decision === 'lookup_completed') summary.lookups += 1;
      const key = workObjectKey(row.work_object_kind, row.work_object_id);
      const existing = summary.workObjects.find(
        (entry) => workObjectKey(entry.kind, entry.id) === key,
      );
      if (existing) existing.calls += 1;
      else summary.workObjects.push({ kind: row.work_object_kind, id: row.work_object_id, calls: 1 });
    } else if (row.decision === 'quota_exceeded') {
      summary.quotaHits += 1;
    } else if (row.decision === 'refused_unattached') {
      summary.refusedUnattached += 1;
    }
  }

  return [...byActor.values()].sort((a, b) => b.costMicros - a.costMicros);
}
