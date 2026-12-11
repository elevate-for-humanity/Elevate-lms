/**
 * Durable store for application snags (slice 2 of the application-snags
 * convergence fix).
 *
 * Slice 1's reconciler (fix/application-snags-convergence-core) classifies
 * stalls into snags shaped like {@link ApplicationSnagInput}. This module is
 * the one call the coordinator wires into that reconciler route:
 *
 *   await syncApplicationSnags(db, snags);
 *
 * where `db` is the service-role admin client (requireAdminClient()). It
 * upserts every snag the run saw into public.application_snags (one row per
 * dedupe_key, first_seen_at preserved across runs, resolved_at cleared if a
 * resolved snag reappears) and stamps resolved_at on every previously open
 * snag the run no longer sees. The staff list at /operations/snags reads the
 * open rows back, grouped by owner via {@link groupOpenSnagsByOwner}.
 *
 * The table is service-role only (RLS enabled, no anon/authenticated
 * access); never call this with a user-scoped client.
 */

export type ApplicationSnagOwner = 'applicant' | 'staff' | 'system';

/** Snag shape produced by the slice 1 convergence classifier. */
export interface ApplicationSnagInput {
  dedupeKey: string;
  role: string;
  subjectId: string;
  blocker: string;
  owner: ApplicationSnagOwner;
  nextStep: string;
  severity?: string;
  metadata?: Record<string, unknown>;
  // Extra classifier fields (ageHours, selfRepair, ...) are ignored, so the
  // slice 1 classify() output can be passed through with a field mapping.
  [extra: string]: unknown;
}

/** Row shape of public.application_snags. */
export interface ApplicationSnagRow {
  dedupe_key: string;
  role: string;
  subject_id: string;
  blocker: string;
  owner: ApplicationSnagOwner;
  next_step: string;
  severity: string;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  metadata: Record<string, unknown>;
}

interface SnagQueryResult {
  error: { message: string } | null;
}

interface SnagUpdateBuilder extends PromiseLike<SnagQueryResult> {
  is(column: string, value: null): SnagUpdateBuilder;
  not(column: string, operator: string, value: string): SnagUpdateBuilder;
}

/** Minimal structural slice of the Supabase service-role client used here. */
export interface SnagStoreClient {
  from(table: 'application_snags'): {
    upsert(
      rows: Array<Record<string, unknown>>,
      options: { onConflict: string },
    ): PromiseLike<SnagQueryResult>;
    update(values: Record<string, unknown>): SnagUpdateBuilder;
  };
}

const OWNERS: ReadonlySet<string> = new Set(['applicant', 'staff', 'system']);

function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`APPLICATION_SNAG_INVALID: ${field} must be a non-empty string`);
  }
  return value.trim();
}

/**
 * Build the upsert payload for one snag. first_seen_at is deliberately
 * omitted: the column default stamps it on insert, and omitting it from the
 * payload keeps the original first-seen time when a later run upserts the
 * same dedupe_key, so the staff list shows the true age of the stall.
 */
export function buildSnagUpsertPayload(
  snag: ApplicationSnagInput,
  now: Date = new Date(),
): Record<string, unknown> {
  if (!OWNERS.has(snag.owner)) {
    throw new Error(`APPLICATION_SNAG_INVALID: owner must be applicant, staff, or system`);
  }
  const metadata = snag.metadata ?? {};
  if (typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('APPLICATION_SNAG_INVALID: metadata must be a plain object');
  }
  return {
    dedupe_key: requireText(snag.dedupeKey, 'dedupeKey'),
    role: requireText(snag.role, 'role'),
    subject_id: requireText(snag.subjectId, 'subjectId'),
    blocker: requireText(snag.blocker, 'blocker'),
    owner: snag.owner,
    next_step: requireText(snag.nextStep, 'nextStep'),
    severity: typeof snag.severity === 'string' && snag.severity.trim() !== ''
      ? snag.severity.trim()
      : 'advisory',
    last_seen_at: now.toISOString(),
    // A snag seen again after resolving is open again.
    resolved_at: null,
    metadata,
  };
}

/** Upsert every snag seen in this run. Duplicate dedupe keys: last wins. */
export async function upsertApplicationSnags(
  db: SnagStoreClient,
  snags: ApplicationSnagInput[],
  now: Date = new Date(),
): Promise<{ upserted: number }> {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const snag of snags) {
    const payload = buildSnagUpsertPayload(snag, now);
    byKey.set(payload.dedupe_key as string, payload);
  }
  if (byKey.size === 0) return { upserted: 0 };
  const { error } = await db
    .from('application_snags')
    .upsert([...byKey.values()], { onConflict: 'dedupe_key' });
  if (error) throw new Error(`APPLICATION_SNAG_UPSERT_FAILED: ${error.message}`);
  return { upserted: byKey.size };
}

function postgrestInList(values: string[]): string {
  return `(${values.map((value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')})`;
}

/**
 * Stamp resolved_at on open snags this run did not see. With no active keys
 * every open snag resolves (a clean run empties the staff list).
 */
export async function resolveMissingApplicationSnags(
  db: SnagStoreClient,
  activeDedupeKeys: string[],
  now: Date = new Date(),
): Promise<void> {
  let query = db
    .from('application_snags')
    .update({ resolved_at: now.toISOString() })
    .is('resolved_at', null);
  const keys = [...new Set(activeDedupeKeys.map((key) => requireText(key, 'dedupeKey')))];
  if (keys.length > 0) {
    query = query.not('dedupe_key', 'in', postgrestInList(keys));
  }
  const { error } = await query;
  if (error) throw new Error(`APPLICATION_SNAG_RESOLVE_FAILED: ${error.message}`);
}

/**
 * The single reconciler integration point: record what this run saw and
 * resolve what it no longer sees, so /operations/snags always shows the
 * current open stalls with their original first-seen age.
 */
export async function syncApplicationSnags(
  db: SnagStoreClient,
  snags: ApplicationSnagInput[],
  now: Date = new Date(),
  options: { resolveMissing?: boolean } = {},
): Promise<{ upserted: number }> {
  const result = await upsertApplicationSnags(db, snags, now);
  // Resolving absent rows is only sound when the caller scanned the whole
  // population; a bounded or partially failed scan passes false so
  // unchecked stalls stay visible instead of being stamped resolved.
  if (options.resolveMissing !== false) {
    await resolveMissingApplicationSnags(db, snags.map((snag) => snag.dedupeKey), now);
  }
  return result;
}

export interface OpenSnagGroup {
  owner: ApplicationSnagOwner;
  snags: Array<ApplicationSnagRow & { ageHours: number }>;
}

const OWNER_ORDER: ApplicationSnagOwner[] = ['staff', 'system', 'applicant'];
const SEVERITY_RANK: Record<string, number> = { critical: 0, blocked: 1, high: 1, advisory: 2 };

/**
 * Group open snags for the staff list: staff-owned first (actionable now),
 * then system, then applicant; within a group, worst severity and oldest
 * first. Resolved rows are excluded defensively even if the query already
 * filtered them.
 */
export function groupOpenSnagsByOwner(
  rows: ApplicationSnagRow[],
  now: Date = new Date(),
): OpenSnagGroup[] {
  const open = rows
    .filter((row) => row.resolved_at == null)
    .map((row) => ({
      ...row,
      ageHours: Math.max(0, (now.getTime() - new Date(row.first_seen_at).getTime()) / 3_600_000),
    }));
  return OWNER_ORDER
    .map((owner) => ({
      owner,
      snags: open
        .filter((row) => row.owner === owner)
        .sort((a, b) => {
          const rank = (SEVERITY_RANK[a.severity] ?? 2) - (SEVERITY_RANK[b.severity] ?? 2);
          return rank !== 0 ? rank : b.ageHours - a.ageHours;
        }),
    }))
    .filter((group) => group.snags.length > 0);
}

export function formatSnagAge(ageHours: number): string {
  if (!Number.isFinite(ageHours) || ageHours < 1) return 'under 1 hour';
  if (ageHours < 48) return `${Math.floor(ageHours)}h`;
  return `${Math.floor(ageHours / 24)}d ${Math.floor(ageHours % 24)}h`;
}
