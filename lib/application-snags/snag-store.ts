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
  // Extra classifier fields (ageHours, selfRepair, ...) are ignored at runtime.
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
  in(column: string, values: string[]): SnagUpdateBuilder;
  lt(column: string, value: string): SnagUpdateBuilder;
  or(filters: string): SnagUpdateBuilder;
}

type OpenSnag = Pick<ApplicationSnagRow, 'dedupe_key' | 'role' | 'subject_id'>;
type ScannedSubject = Pick<ApplicationSnagInput, 'role' | 'subjectId'>;

interface SnagReadBuilder extends PromiseLike<SnagQueryResult & { data: OpenSnag[] | null }> {
  is(column: string, value: null): SnagReadBuilder;
  lt(column: string, value: string): SnagReadBuilder;
  gt(column: string, value: string): SnagReadBuilder;
  in(column: string, values: string[]): SnagReadBuilder;
  order(column: string): SnagReadBuilder;
  limit(count: number): SnagReadBuilder;
}

interface ScanScope {
  resolveMissing?: boolean;
  completeRoles?: string[];
  scannedSubjects?: ScannedSubject[];
  protectedSubjects?: ScannedSubject[];
}

/** Minimal structural slice of the Supabase service-role client used here. */
export interface SnagStoreClient {
  from(table: 'application_snags'): {
    select(columns: 'dedupe_key,role,subject_id'): SnagReadBuilder;
    upsert(
      rows: Array<Record<string, unknown>>,
      options: { onConflict: string; ignoreDuplicates: boolean },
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
    .upsert([...byKey.values()], { onConflict: 'dedupe_key', ignoreDuplicates: true });
  if (error) throw new Error(`APPLICATION_SNAG_UPSERT_FAILED: ${error.message}`);
  // Never let an older scan overwrite a later observation or resolution.
  // Group identical changes so repeated blockers take one bounded update.
  const groups = new Map<string, { patch: Record<string, unknown>; keys: string[] }>();
  for (const [key, payload] of byKey) {
    const patch = { ...payload };
    // A stable dedupe key already identifies the role and subject.
    delete patch.dedupe_key;
    delete patch.role;
    delete patch.subject_id;
    const signature = JSON.stringify(patch);
    const group = groups.get(signature) ?? { patch, keys: [] };
    group.keys.push(key);
    groups.set(signature, group);
  }
  const timestamp = now.toISOString();
  for (const { patch, keys } of groups.values()) {
    for (let start = 0; start < keys.length; start += 50) {
      const refresh = await db.from('application_snags')
        .update(patch)
        .in('dedupe_key', keys.slice(start, start + 50))
        .lt('last_seen_at', timestamp)
        .or(`resolved_at.is.null,resolved_at.lt.${timestamp}`);
      if (refresh.error) throw new Error(`APPLICATION_SNAG_REFRESH_FAILED: ${refresh.error.message}`);
    }
  }
  return { upserted: byKey.size };
}

function subjectKey({ role, subjectId }: ScannedSubject): string {
  return JSON.stringify([requireText(role, 'role'), requireText(subjectId, 'subjectId')]);
}

/**
 * Scan only older open tasks. Independently exclude every key this run
 * observed, including rows from writers using the previous contract. Recheck
 * the timestamp at write time in case newer evidence arrived after the read.
 */
export async function resolveMissingApplicationSnags(
  db: SnagStoreClient,
  activeDedupeKeys: string[],
  now: Date = new Date(),
  scope: ScanScope = {},
): Promise<void> {
  const active = new Set(activeDedupeKeys.map(key => requireText(key, 'dedupeKey')));
  const protectedKeys = new Set(scope.protectedSubjects?.map(subjectKey));
  if (scope.resolveMissing !== false) {
    await resolveOlderTasks(db, now, active, protectedKeys);
    return;
  }

  const complete = new Set(scope.completeRoles);
  if (complete.size) {
    await resolveOlderTasks(db, now, active, protectedKeys, [...complete]);
  }
  const partial = new Map<string, Set<string>>();
  for (const subject of scope.scannedSubjects ?? []) {
    const role = requireText(subject.role, 'role');
    if (complete.has(role) || protectedKeys.has(subjectKey(subject))) continue;
    const ids = partial.get(role) ?? new Set<string>();
    ids.add(requireText(subject.subjectId, 'subjectId'));
    partial.set(role, ids);
  }
  for (const [role, ids] of partial) {
    const subjects = [...ids];
    for (let start = 0; start < subjects.length; start += 50) {
      await resolveOlderTasks(db, now, active, protectedKeys, [role], subjects.slice(start, start + 50));
    }
  }
}

async function resolveOlderTasks(
  db: SnagStoreClient,
  now: Date,
  active: Set<string>,
  protectedKeys: Set<string>,
  roles?: string[],
  subjects?: string[],
): Promise<void> {
  const timestamp = now.toISOString();
  // A key cursor stays stable as resolved rows leave the result set. Bound
  // each update URL independently of the size of the active population.
  let cursor: string | undefined;
  while (true) {
    let query = db.from('application_snags')
      .select('dedupe_key,role,subject_id')
      .is('resolved_at', null)
      .lt('last_seen_at', timestamp);
    if (roles) query = query.in('role', roles);
    if (subjects) query = query.in('subject_id', subjects);
    if (cursor) query = query.gt('dedupe_key', cursor);
    const { data, error } = await query.order('dedupe_key').limit(50);
    if (error || !data) {
      throw new Error(`APPLICATION_SNAG_READ_FAILED: ${error?.message ?? 'missing rows'}`);
    }
    if (data.length === 0) return;
    const next = requireText(data[data.length - 1].dedupe_key, 'dedupeKey');
    if (cursor === next) throw new Error('APPLICATION_SNAG_READ_FAILED: repeated page');
    cursor = next;

    const keys = data.filter(row => {
      const subject = subjectKey({ role: row.role, subjectId: row.subject_id });
      return !active.has(row.dedupe_key) && !protectedKeys.has(subject);
    }).map(row => row.dedupe_key);
    if (keys.length === 0) continue;

    const updated = await db.from('application_snags')
      .update({ resolved_at: timestamp })
      .is('resolved_at', null)
      .lt('last_seen_at', timestamp)
      .in('dedupe_key', keys);
    if (updated.error) throw new Error(`APPLICATION_SNAG_RESOLVE_FAILED: ${updated.error.message}`);
  }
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
  options: ScanScope = {},
): Promise<{ upserted: number }> {
  const result = await upsertApplicationSnags(db, snags, now);
  await resolveMissingApplicationSnags(db, snags.map(snag => snag.dedupeKey), now, options);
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
