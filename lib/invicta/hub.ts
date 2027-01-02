import { INVICTA_CUSTOMER_RUN_FILTER } from './customer-run-scope';
import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaCreditBalance } from './credits';
import { INVICTA_CREDIT_COSTS } from './credit-policy';
import { INVICTA_APP_SLUG } from './plans';
import { getInvictaWorkspace } from './provisioning';

/**
 * Invicta hub — the data layer behind the standalone app's home:
 * spaces (groupings of a customer's runs), goals (outcomes and the runs
 * aimed at them), the customer/studio chat, the library (artifacts +
 * previews across the customer's runs), the activity feed, and the
 * derived ideas list (lib/invicta/direct-job.ts turns an acted idea
 * into a real job).
 *
 * Tables: supabase/migrations/20261224250000_invicta_hub.sql. Jobs stay
 * public.studio_runs rows; the hub only links a customer's OWN runs to
 * their spaces / goals and reads run records back in two steps (links
 * first, then the runs) — no joins, and every query is scoped by
 * user_id server-side, so another customer's space, goal, or run is
 * indistinguishable from a missing one.
 */

// ─── Shared helpers ─────────────────────────────────────────────────────────

type DbRow = Record<string, any>;

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = String((error as { code?: unknown }).code ?? '');
  const message = String((error as { message?: unknown }).message ?? '');
  return code === '23505' || /duplicate|unique/i.test(message);
}

function truncateText(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).trimEnd()}…`;
}

// ─── Spaces ─────────────────────────────────────────────────────────────────

export interface InvictaSpaceSettings {
  stack?: string | null;
  environment?: string | null;
  default_model?: string | null;
  default_intensity?: string | null;
}

export interface InvictaSpace {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  settings: InvictaSpaceSettings;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

const SPACE_COLUMNS = 'id, user_id, name, description, settings, archived_at, created_at, updated_at';

function toSpace(row: DbRow): InvictaSpace {
  const rawSettings = row.settings;
  const settings =
    rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
      ? (rawSettings as InvictaSpaceSettings)
      : {};
  return {
    id: row.id,
    user_id: row.user_id,
    name: row.name,
    description: row.description ?? null,
    settings,
    archived_at: row.archived_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listInvictaSpaces(
  db: SupabaseClient<any>,
  userId: string,
): Promise<Array<InvictaSpace & { runCount: number }>> {
  const { data } = await db
    .from('invicta_spaces')
    .select(SPACE_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  const spaces = ((data ?? []) as DbRow[])
    .map(toSpace)
    .filter((space) => space.archived_at === null);
  if (spaces.length === 0) return [];

  const { data: links } = await db
    .from('invicta_space_runs')
    .select('space_id')
    .eq('user_id', userId)
    .in(
      'space_id',
      spaces.map((space) => space.id),
    );
  const counts = new Map<string, number>();
  for (const link of (links ?? []) as DbRow[]) {
    counts.set(link.space_id, (counts.get(link.space_id) ?? 0) + 1);
  }
  return spaces.map((space) => ({ ...space, runCount: counts.get(space.id) ?? 0 }));
}

export async function createInvictaSpace(
  db: SupabaseClient<any>,
  userId: string,
  input: { name: string; description?: string | null; settings?: InvictaSpaceSettings },
): Promise<InvictaSpace> {
  const { data, error } = await db
    .from('invicta_spaces')
    .insert({
      user_id: userId,
      name: input.name,
      description: input.description ?? null,
      settings: input.settings ?? {},
    })
    .select(SPACE_COLUMNS)
    .single();
  if (error) throw new Error(`Invicta space could not be created: ${error.message}`);
  return toSpace(data as DbRow);
}

export async function getInvictaSpace(
  db: SupabaseClient<any>,
  userId: string,
  spaceId: string,
): Promise<InvictaSpace | null> {
  const { data } = await db
    .from('invicta_spaces')
    .select(SPACE_COLUMNS)
    .eq('id', spaceId)
    .eq('user_id', userId)
    .maybeSingle();
  return data ? toSpace(data as DbRow) : null;
}

export async function updateInvictaSpace(
  db: SupabaseClient<any>,
  userId: string,
  spaceId: string,
  patch: {
    name?: string;
    description?: string | null;
    settings?: InvictaSpaceSettings;
    archived?: boolean;
  },
): Promise<InvictaSpace | null> {
  const existing = await getInvictaSpace(db, userId, spaceId);
  if (!existing) return null;
  const update: DbRow = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.description !== undefined) update.description = patch.description;
  if (patch.settings !== undefined) update.settings = patch.settings;
  if (patch.archived !== undefined) {
    update.archived_at = patch.archived ? new Date().toISOString() : null;
  }
  const { error } = await db
    .from('invicta_spaces')
    .update(update)
    .eq('id', spaceId)
    .eq('user_id', userId);
  if (error) throw new Error(`Invicta space could not be updated: ${error.message}`);
  return getInvictaSpace(db, userId, spaceId);
}

export async function archiveInvictaSpace(
  db: SupabaseClient<any>,
  userId: string,
  spaceId: string,
): Promise<boolean> {
  const updated = await updateInvictaSpace(db, userId, spaceId, { archived: true });
  return updated !== null;
}

// ─── Run summaries ──────────────────────────────────────────────────────────

export interface InvictaRunSummary {
  id: string;
  goal: string;
  status: string;
  preview_url: string | null;
  created_at: string;
  completed_at: string | null;
  kind: 'studio' | 'browser';
  steps: { total: number; completed: number };
}

const RUN_COLUMNS = 'id, goal, status, preview_url, created_at, completed_at';

export async function getRunSummaries(
  db: SupabaseClient<any>,
  userId: string,
  runIds: string[],
): Promise<Map<string, InvictaRunSummary>> {
  const summaries = new Map<string, InvictaRunSummary>();
  if (runIds.length === 0) return summaries;

  const { data: runs } = await db
    .from('studio_runs')
    .select(RUN_COLUMNS)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .in('id', runIds);
  const runRows = (runs ?? []) as DbRow[];
  if (runRows.length === 0) return summaries;
  const ownedIds = runRows.map((run) => run.id);

  const [{ data: steps }, { data: submittedEvents }] = await Promise.all([
    db.from('studio_run_steps').select('run_id, status').in('run_id', ownedIds),
    // Job kind is recorded on the run's own event ledger at creation
    // ('invicta.job.submitted' — see lib/invicta/direct-job.ts); runs
    // without that event have no recorded job kind.
    db
      .from('studio_run_events')
      .select('run_id, payload')
      .eq('event_type', 'invicta.job.submitted')
      .in('run_id', ownedIds),
  ]);

  const rollups = new Map<string, { total: number; completed: number }>();
  for (const step of (steps ?? []) as DbRow[]) {
    const rollup = rollups.get(step.run_id) ?? { total: 0, completed: 0 };
    rollup.total += 1;
    if (step.status === 'verified' || step.status === 'skipped') rollup.completed += 1;
    rollups.set(step.run_id, rollup);
  }
  const kinds = new Map<string, 'studio' | 'browser'>();
  for (const event of (submittedEvents ?? []) as DbRow[]) {
    const jobKind = (event.payload as DbRow | null)?.job_kind;
    kinds.set(event.run_id, jobKind === 'browser' ? 'browser' : 'studio');
  }

  for (const run of runRows) {
    summaries.set(run.id, {
      id: run.id,
      goal: run.goal,
      status: run.status,
      preview_url: run.preview_url ?? null,
      created_at: run.created_at,
      completed_at: run.completed_at ?? null,
      kind: kinds.get(run.id) ?? 'studio',
      steps: rollups.get(run.id) ?? { total: 0, completed: 0 },
    });
  }
  return summaries;
}

async function runOwnedBy(
  db: SupabaseClient<any>,
  userId: string,
  runId: string,
): Promise<boolean> {
  const { data } = await db
    .from('studio_runs')
    .select('id')
    .eq('id', runId)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .maybeSingle();
  return Boolean(data);
}

// ─── Space ↔ run links ──────────────────────────────────────────────────────

export async function attachRunToSpace(
  db: SupabaseClient<any>,
  userId: string,
  spaceId: string,
  runId: string,
): Promise<{ attached: true } | { attached: false; reason: 'space_not_found' | 'run_not_found' }> {
  const space = await getInvictaSpace(db, userId, spaceId);
  if (!space) return { attached: false, reason: 'space_not_found' };
  if (!(await runOwnedBy(db, userId, runId))) return { attached: false, reason: 'run_not_found' };
  const { error } = await db.from('invicta_space_runs').insert({
    user_id: userId,
    space_id: spaceId,
    run_id: runId,
  });
  if (error) {
    // Already linked: the unique (space_id, run_id) makes attach
    // idempotent — the run IS attached, which is the success state.
    if (isUniqueViolation(error)) return { attached: true };
    throw new Error(`Run could not be attached to the space: ${error.message}`);
  }
  return { attached: true };
}

export async function detachRunFromSpace(
  db: SupabaseClient<any>,
  userId: string,
  spaceId: string,
  runId: string,
): Promise<boolean> {
  const space = await getInvictaSpace(db, userId, spaceId);
  if (!space) return false;
  const { error } = await db
    .from('invicta_space_runs')
    .delete()
    .eq('space_id', spaceId)
    .eq('run_id', runId)
    .eq('user_id', userId);
  return !error;
}

export async function listSpaceRuns(
  db: SupabaseClient<any>,
  userId: string,
  spaceId: string,
): Promise<InvictaRunSummary[] | null> {
  const space = await getInvictaSpace(db, userId, spaceId);
  if (!space) return null;
  const { data: links } = await db
    .from('invicta_space_runs')
    .select('run_id, created_at')
    .eq('space_id', spaceId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  const runIds = ((links ?? []) as DbRow[]).map((link) => link.run_id as string);
  const summaries = await getRunSummaries(db, userId, runIds);
  return runIds
    .map((runId) => summaries.get(runId))
    .filter((summary): summary is InvictaRunSummary => Boolean(summary));
}

// ─── Goals ──────────────────────────────────────────────────────────────────

export interface InvictaGoal {
  id: string;
  user_id: string;
  title: string;
  detail: string | null;
  target_date: string | null;
  status: 'active' | 'achieved' | 'archived';
  space_id: string | null;
  created_at: string;
  updated_at: string;
}

const GOAL_COLUMNS = 'id, user_id, title, detail, target_date, status, space_id, created_at, updated_at';

function toGoal(row: DbRow): InvictaGoal {
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    detail: row.detail ?? null,
    target_date: row.target_date ?? null,
    status: row.status,
    space_id: row.space_id ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listInvictaGoals(
  db: SupabaseClient<any>,
  userId: string,
): Promise<Array<InvictaGoal & { progress: { total: number; completed: number } }>> {
  const { data } = await db
    .from('invicta_goals')
    .select(GOAL_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  const goals = ((data ?? []) as DbRow[]).map(toGoal);
  if (goals.length === 0) return [];

  const { data: links } = await db
    .from('invicta_goal_runs')
    .select('goal_id, run_id')
    .eq('user_id', userId)
    .in(
      'goal_id',
      goals.map((goal) => goal.id),
    );
  const linkRows = (links ?? []) as DbRow[];
  const runIds = [...new Set(linkRows.map((link) => link.run_id as string))];
  const runStatuses = new Map<string, string>();
  if (runIds.length > 0) {
    const { data: runs } = await db
      .from('studio_runs')
      .select('id, status')
      .eq('user_id', userId)
      .or(INVICTA_CUSTOMER_RUN_FILTER)
      .in('id', runIds);
    for (const run of (runs ?? []) as DbRow[]) runStatuses.set(run.id, run.status);
  }
  const progress = new Map<string, { total: number; completed: number }>();
  for (const link of linkRows) {
    const entry = progress.get(link.goal_id) ?? { total: 0, completed: 0 };
    entry.total += 1;
    if (runStatuses.get(link.run_id) === 'completed') entry.completed += 1;
    progress.set(link.goal_id, entry);
  }
  return goals.map((goal) => ({
    ...goal,
    progress: progress.get(goal.id) ?? { total: 0, completed: 0 },
  }));
}

export async function createInvictaGoal(
  db: SupabaseClient<any>,
  userId: string,
  input: { title: string; detail?: string | null; targetDate?: string | null; spaceId?: string | null },
): Promise<InvictaGoal> {
  if (input.spaceId) {
    const space = await getInvictaSpace(db, userId, input.spaceId);
    if (!space) throw new Error('SPACE_NOT_FOUND');
  }
  const { data, error } = await db
    .from('invicta_goals')
    .insert({
      user_id: userId,
      title: input.title,
      detail: input.detail ?? null,
      target_date: input.targetDate ?? null,
      space_id: input.spaceId ?? null,
    })
    .select(GOAL_COLUMNS)
    .single();
  if (error) throw new Error(`Invicta goal could not be created: ${error.message}`);
  return toGoal(data as DbRow);
}

export async function getInvictaGoal(
  db: SupabaseClient<any>,
  userId: string,
  goalId: string,
): Promise<InvictaGoal | null> {
  const { data } = await db
    .from('invicta_goals')
    .select(GOAL_COLUMNS)
    .eq('id', goalId)
    .eq('user_id', userId)
    .maybeSingle();
  return data ? toGoal(data as DbRow) : null;
}

export async function updateInvictaGoal(
  db: SupabaseClient<any>,
  userId: string,
  goalId: string,
  patch: {
    title?: string;
    detail?: string | null;
    targetDate?: string | null;
    status?: 'active' | 'achieved' | 'archived';
    spaceId?: string | null;
  },
): Promise<InvictaGoal | null> {
  const existing = await getInvictaGoal(db, userId, goalId);
  if (!existing) return null;
  if (patch.spaceId) {
    const space = await getInvictaSpace(db, userId, patch.spaceId);
    if (!space) throw new Error('SPACE_NOT_FOUND');
  }
  const update: DbRow = { updated_at: new Date().toISOString() };
  if (patch.title !== undefined) update.title = patch.title;
  if (patch.detail !== undefined) update.detail = patch.detail;
  if (patch.targetDate !== undefined) update.target_date = patch.targetDate;
  if (patch.status !== undefined) update.status = patch.status;
  if (patch.spaceId !== undefined) update.space_id = patch.spaceId;
  const { error } = await db
    .from('invicta_goals')
    .update(update)
    .eq('id', goalId)
    .eq('user_id', userId);
  if (error) throw new Error(`Invicta goal could not be updated: ${error.message}`);
  return getInvictaGoal(db, userId, goalId);
}

export async function attachRunToGoal(
  db: SupabaseClient<any>,
  userId: string,
  goalId: string,
  runId: string,
): Promise<{ attached: true } | { attached: false; reason: 'goal_not_found' | 'run_not_found' }> {
  const goal = await getInvictaGoal(db, userId, goalId);
  if (!goal) return { attached: false, reason: 'goal_not_found' };
  if (!(await runOwnedBy(db, userId, runId))) return { attached: false, reason: 'run_not_found' };
  const { error } = await db.from('invicta_goal_runs').insert({
    user_id: userId,
    goal_id: goalId,
    run_id: runId,
  });
  if (error) {
    if (isUniqueViolation(error)) return { attached: true };
    throw new Error(`Run could not be attached to the goal: ${error.message}`);
  }
  return { attached: true };
}

export async function detachRunFromGoal(
  db: SupabaseClient<any>,
  userId: string,
  goalId: string,
  runId: string,
): Promise<boolean> {
  const goal = await getInvictaGoal(db, userId, goalId);
  if (!goal) return false;
  const { error } = await db
    .from('invicta_goal_runs')
    .delete()
    .eq('goal_id', goalId)
    .eq('run_id', runId)
    .eq('user_id', userId);
  return !error;
}

export async function listGoalRuns(
  db: SupabaseClient<any>,
  userId: string,
  goalId: string,
): Promise<InvictaRunSummary[] | null> {
  const goal = await getInvictaGoal(db, userId, goalId);
  if (!goal) return null;
  const { data: links } = await db
    .from('invicta_goal_runs')
    .select('run_id, created_at')
    .eq('goal_id', goalId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  const runIds = ((links ?? []) as DbRow[]).map((link) => link.run_id as string);
  const summaries = await getRunSummaries(db, userId, runIds);
  return runIds
    .map((runId) => summaries.get(runId))
    .filter((summary): summary is InvictaRunSummary => Boolean(summary));
}

// ─── Chat ───────────────────────────────────────────────────────────────────

export interface InvictaChatMessage {
  id: string;
  user_id: string;
  role: 'customer' | 'studio';
  body: string;
  run_id: string | null;
  /** Per-turn serving record for studio replies (mode, provider,
   * model, owned tier, search use, fallback marker); {} when absent. */
  meta: Record<string, unknown>;
  created_at: string;
}

export async function listChatMessages(
  db: SupabaseClient<any>,
  userId: string,
  limit = 200,
): Promise<InvictaChatMessage[]> {
  const { data } = await db
    .from('invicta_chat_messages')
    .select('id, user_id, role, body, run_id, meta, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
    .limit(limit);
  return ((data ?? []) as DbRow[]).map((row) => ({
    id: row.id,
    user_id: row.user_id,
    role: row.role,
    body: row.body,
    run_id: row.run_id ?? null,
    meta: (row.meta ?? {}) as Record<string, unknown>,
    created_at: row.created_at,
  }));
}

/**
 * The most recent thread messages, oldest first — the conversation-
 * memory source for the chat answer path (gap build-out, Dec 27,
 * 2026). listChatMessages above serves the thread display from the
 * start of the thread; memory needs the tail, so this reads the
 * newest `limit` rows and reverses them into thread order.
 */
export async function listRecentChatMessages(
  db: SupabaseClient<any>,
  userId: string,
  limit = 48,
): Promise<InvictaChatMessage[]> {
  const { data } = await db
    .from('invicta_chat_messages')
    .select('id, user_id, role, body, run_id, meta, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit);
  return ((data ?? []) as DbRow[])
    .map((row) => ({
      id: row.id,
      user_id: row.user_id,
      role: row.role,
      body: row.body,
      run_id: row.run_id ?? null,
      meta: (row.meta ?? {}) as Record<string, unknown>,
      created_at: row.created_at,
    }))
    .reverse();
}

export async function recordChatMessage(
  db: SupabaseClient<any>,
  userId: string,
  input: {
    role: 'customer' | 'studio';
    body: string;
    runId?: string | null;
    meta?: Record<string, unknown> | null;
  },
): Promise<InvictaChatMessage> {
  const { data, error } = await db
    .from('invicta_chat_messages')
    .insert({
      user_id: userId,
      role: input.role,
      body: input.body,
      run_id: input.runId ?? null,
      meta: input.meta ?? {},
    })
    .select('id, user_id, role, body, run_id, meta, created_at')
    .single();
  if (error) throw new Error(`Invicta chat message could not be recorded: ${error.message}`);
  const row = data as DbRow;
  return {
    id: row.id,
    user_id: row.user_id,
    role: row.role,
    body: row.body,
    run_id: row.run_id ?? null,
    meta: (row.meta ?? {}) as Record<string, unknown>,
    created_at: row.created_at,
  };
}

// ─── Library ────────────────────────────────────────────────────────────────

export interface InvictaLibraryItem {
  id: string;
  kind: 'artifact' | 'preview';
  name: string;
  artifactType: string | null;
  status: string;
  uri: string | null;
  runId: string;
  runGoal: string;
  created_at: string;
}

export async function listInvictaLibrary(
  db: SupabaseClient<any>,
  userId: string,
  opts: { q?: string; spaceId?: string; limit?: number } = {},
): Promise<InvictaLibraryItem[]> {
  const limit = opts.limit ?? 200;

  type RunRef = { id: string; goal: string; status: string; preview_url: string | null; created_at: string };
  let runRefs: RunRef[] = [];
  if (opts.spaceId) {
    const spaceRuns = await listSpaceRuns(db, userId, opts.spaceId);
    if (!spaceRuns) return [];
    runRefs = spaceRuns.map((run) => ({
      id: run.id,
      goal: run.goal,
      status: run.status,
      preview_url: run.preview_url,
      created_at: run.created_at,
    }));
  } else {
    const { data: runs } = await db
      .from('studio_runs')
      .select(RUN_COLUMNS)
      .eq('user_id', userId)
      .or(INVICTA_CUSTOMER_RUN_FILTER)
      .order('created_at', { ascending: false })
      .limit(100);
    runRefs = ((runs ?? []) as DbRow[]).map((run) => ({
      id: run.id,
      goal: run.goal,
      status: run.status,
      preview_url: run.preview_url ?? null,
      created_at: run.created_at,
    }));
  }
  const runById = new Map(runRefs.map((run) => [run.id, run]));

  const items: InvictaLibraryItem[] = [];
  if (runRefs.length > 0) {
    const { data: artifacts } = await db
      .from('studio_run_artifacts')
      .select('id, artifact_type, name, uri, status, run_id, created_at')
      .in(
        'run_id',
        runRefs.map((run) => run.id),
      )
      .order('created_at', { ascending: false });
    for (const artifact of (artifacts ?? []) as DbRow[]) {
      const run = runById.get(artifact.run_id);
      items.push({
        id: artifact.id,
        kind: 'artifact',
        name: artifact.name,
        artifactType: artifact.artifact_type ?? null,
        status: artifact.status,
        uri: artifact.uri ?? null,
        runId: artifact.run_id,
        runGoal: run?.goal ?? '',
        created_at: artifact.created_at,
      });
    }
  }
  for (const run of runRefs) {
    if (run.preview_url) {
      items.push({
        id: `preview:${run.id}`,
        kind: 'preview',
        name: 'Live preview',
        artifactType: null,
        status: run.status,
        uri: run.preview_url,
        runId: run.id,
        runGoal: run.goal,
        created_at: run.created_at,
      });
    }
  }

  // Platform-workspace deliverables (Dec 28, 2026): a staged platform
  // job's files ARE the deliverable, but no lane writes artifact rows
  // for them — until this expansion the Library could only ever show
  // the run's single preview item. Each built file becomes its own
  // deliverable item, opening through the job's own preview route
  // (the owner-scoped path that serves that exact file). Read from
  // the lane ledger, scoped by BOTH the run ids already proven to be
  // the customer's (runRefs) and the owner id.
  if (runRefs.length > 0) {
    const { data: platformJobs } = await db
      .from('invicta_platform_jobs')
      .select('run_id, state, result')
      .eq('owner_id', userId)
      .eq('state', 'staged')
      .in(
        'run_id',
        runRefs.map((run) => run.id),
      );
    for (const job of (platformJobs ?? []) as DbRow[]) {
      const run = runById.get(job.run_id);
      const result = job.result as { files?: Array<{ path?: unknown }> } | null;
      if (!run || !run.preview_url || !Array.isArray(result?.files)) continue;
      for (const file of result.files) {
        if (typeof file?.path !== 'string' || !file.path) continue;
        const encoded = file.path.split('/').map(encodeURIComponent).join('/');
        items.push({
          id: `file:${run.id}:${file.path}`,
          kind: 'artifact',
          name: file.path,
          artifactType: 'built_file',
          status: run.status,
          uri: `${run.preview_url}/${encoded}`,
          runId: run.id,
          runGoal: run.goal,
          created_at: run.created_at,
        });
      }
    }
  }

  const q = opts.q?.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (item) =>
          item.name.toLowerCase().includes(q) || item.runGoal.toLowerCase().includes(q),
      )
    : items;
  filtered.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  return filtered.slice(0, limit);
}

// ─── Feed ───────────────────────────────────────────────────────────────────

export interface InvictaFeedItem {
  id: string;
  kind: 'job_started' | 'job_completed' | 'job_failed' | 'credit' | 'provisioning' | 'digest';
  title: string;
  detail: string | null;
  at: string;
  runId: string | null;
}

function failureDetail(failure: unknown): string | null {
  if (typeof failure === 'string') return failure;
  if (failure && typeof failure === 'object') {
    const message = (failure as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return null;
}

function creditTitle(operation: unknown, source: unknown, creditsDelta: number): string {
  const op = typeof operation === 'string' ? operation : '';
  if (op === 'grade_auto_upgrade') return 'Automatic grade upgrade';
  if (op === 'studio_job' || op === 'browser_job') return 'Job charged';
  if (/purchase|subscription|trial|grant/.test(op)) return 'Credits added';
  if (source === 'purchase' || source === 'subscription' || source === 'trial') {
    return 'Credits added';
  }
  return creditsDelta > 0 ? 'Credits added' : 'Job charged';
}

/**
 * Workspace provisioning steps and statuses in the customer's words —
 * the Feed never shows raw enum values like `supabase_project` or
 * `succeeded`. Unknown values fall back to a de-snaked rendering.
 */
const PROVISIONING_STEP_LABELS: Record<string, string> = {
  github_repository: 'GitHub repository',
  supabase_project: 'Supabase project',
  workspace: 'Workspace setup',
};

const PROVISIONING_STATUS_LABELS: Record<string, string> = {
  succeeded: 'Completed',
  skipped: 'Skipped for now — this step runs once your accounts are connected.',
  failed: 'Needs attention',
  pending: 'In progress',
  running: 'In progress',
};

function humanizeFeedToken(value: string): string {
  const words = value.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : value;
}

export async function listInvictaFeed(
  db: SupabaseClient<any>,
  userId: string,
  limit = 60,
): Promise<InvictaFeedItem[]> {
  const items: InvictaFeedItem[] = [];

  const { data: runs } = await db
    .from('studio_runs')
    .select('id, goal, status, failure, created_at, completed_at, updated_at')
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .order('created_at', { ascending: false })
    .limit(100);
  for (const run of (runs ?? []) as DbRow[]) {
    items.push({
      id: `run:${run.id}`,
      kind: 'job_started',
      title: run.goal,
      detail: null,
      at: run.created_at,
      runId: run.id,
    });
    if (run.status === 'completed') {
      items.push({
        id: `run:${run.id}:completed`,
        kind: 'job_completed',
        title: run.goal,
        detail: null,
        at: run.completed_at ?? run.updated_at ?? run.created_at,
        runId: run.id,
      });
    } else if (run.status === 'failed') {
      items.push({
        id: `run:${run.id}:failed`,
        kind: 'job_failed',
        title: run.goal,
        detail: failureDetail(run.failure),
        at: run.completed_at ?? run.updated_at ?? run.created_at,
        runId: run.id,
      });
    }
  }

  const { data: ledger } = await db
    .from('user_app_credit_ledger')
    .select('id, operation, source, credits_delta, balance_after, created_at')
    .eq('user_id', userId)
    .eq('app_slug', INVICTA_APP_SLUG)
    .order('created_at', { ascending: false })
    .limit(100);
  for (const row of (ledger ?? []) as DbRow[]) {
    const delta = Number(row.credits_delta ?? 0);
    items.push({
      id: `ledger:${row.id}`,
      kind: 'credit',
      title: creditTitle(row.operation, row.source, delta),
      detail: `${delta > 0 ? '+' : ''}${delta} credits · balance ${row.balance_after}`,
      at: row.created_at,
      runId: null,
    });
  }

  const { data: provisioning } = await db
    .from('invicta_provisioning_events')
    .select('id, step, status, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  for (const row of (provisioning ?? []) as DbRow[]) {
    const step = String(row.step ?? '');
    const status = row.status == null ? null : String(row.status);
    items.push({
      id: `prov:${row.id}`,
      kind: 'provisioning',
      title: `Workspace — ${PROVISIONING_STEP_LABELS[step] ?? humanizeFeedToken(step)}`,
      detail:
        status == null
          ? null
          : (PROVISIONING_STATUS_LABELS[status] ?? humanizeFeedToken(status)),
      at: row.created_at,
      runId: null,
    });
  }

  // Posts Invicta itself writes for the customer (migration
  // 20261227170000) — today the scheduled digest, composed from the
  // customer's own records by lib/invicta/schedules.ts. They merge
  // into the same feed as the derived activity items.
  const { data: posts } = await db
    .from('invicta_feed_posts')
    .select('id, kind, title, body, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  for (const row of (posts ?? []) as DbRow[]) {
    items.push({
      id: `post:${row.id}`,
      kind: 'digest',
      title: row.title,
      detail: row.body ?? null,
      at: row.created_at,
      runId: null,
    });
  }

  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return items.slice(0, limit);
}

// ─── Ideas ──────────────────────────────────────────────────────────────────

export interface InvictaIdea {
  key: string;
  title: string;
  body: string;
  action:
    | { type: 'job'; goal: string; kind: 'studio' | 'browser'; spaceId?: string; goalId?: string }
    | { type: 'link'; href: string; label: string };
}

const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

export async function listInvictaIdeas(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaIdea[]> {
  const ideas: InvictaIdea[] = [];

  // 1. Workspace not ready — offered as the optional plug-in it is.
  // Chat, questions, plug-ins and every job that does not need a code
  // workspace work without any connection; connecting only unlocks
  // the jobs that run in the customer's own repository and project.
  const workspace = await getInvictaWorkspace(db, userId).catch(() => null);
  if (!workspace || workspace.status !== 'ready') {
    ideas.push({
      key: 'connect-workspace',
      title: 'Connect your accounts to unlock workspace jobs',
      body: 'Everything here already works without a connection. Connecting GitHub and Supabase is an optional plug-in: it provisions a workspace in your own accounts, so jobs can run against your own repository and project.',
      action: { type: 'link', href: '#connectors', label: 'See the connectors' },
    });
  }

  // The customer's own recent runs drive the next three ideas.
  const { data: runData } = await db
    .from('studio_runs')
    .select(RUN_COLUMNS)
    .eq('user_id', userId)
    .or(INVICTA_CUSTOMER_RUN_FILTER)
    .order('created_at', { ascending: false })
    .limit(50);
  const runs = (runData ?? []) as DbRow[];

  // 2. The 3 most recent failed runs.
  const failedRuns = runs.filter((run) => run.status === 'failed').slice(0, 3);
  if (failedRuns.length > 0) {
    const summaries = await getRunSummaries(
      db,
      userId,
      failedRuns.map((run) => run.id as string),
    );
    for (const run of failedRuns) {
      const goal = String(run.goal ?? '');
      ideas.push({
        key: `failed-run:${run.id}`,
        title: 'A job needs attention',
        body: `“${truncateText(goal, 140)}” failed. PARIS can pick it up, fix what went wrong, and finish it.`,
        action: {
          type: 'job',
          goal: `Fix and finish the failed job: ${goal}`,
          kind: summaries.get(run.id)?.kind ?? 'studio',
        },
      });
    }
  }

  // 3. The single most recent completed run.
  const latestCompleted = runs.find((run) => run.status === 'completed');
  if (latestCompleted) {
    const goal = String(latestCompleted.goal ?? '');
    ideas.push({
      key: `extend-run:${latestCompleted.id}`,
      title: 'Build on your latest result',
      body: `“${truncateText(goal, 140)}” completed. Direct the next improvement while the context is fresh.`,
      action: {
        type: 'job',
        goal: `Continue from the completed job “${goal}” and implement the next most valuable improvement.`,
        kind: 'studio',
      },
    });
  }

  // 4. Active goals with no runs yet (max 3).
  const goals = await listInvictaGoals(db, userId);
  for (const goal of goals
    .filter((entry) => entry.status === 'active' && entry.progress.total === 0)
    .slice(0, 3)) {
    const goalText = goal.detail ? `${goal.title} — ${goal.detail}` : goal.title;
    ideas.push({
      key: `goal-start:${goal.id}`,
      title: 'Start on your goal',
      body: goal.title,
      action: { type: 'job', goal: goalText.slice(0, 500), kind: 'studio', goalId: goal.id },
    });
  }

  // 5. Spaces with no runs, or quiet for more than 14 days (max 2).
  const spaces = await listInvictaSpaces(db, userId);
  let spaceIdeas = 0;
  for (const space of spaces) {
    if (spaceIdeas >= 2) break;
    const spaceRuns = await listSpaceRuns(db, userId, space.id);
    const hasRuns = Boolean(spaceRuns && spaceRuns.length > 0);
    let latestRunAt: string | null = null;
    for (const run of spaceRuns ?? []) {
      if (!latestRunAt || run.created_at > latestRunAt) latestRunAt = run.created_at;
    }
    const quiet =
      !hasRuns ||
      (latestRunAt !== null && Date.now() - new Date(latestRunAt).getTime() > FOURTEEN_DAYS_MS);
    if (!quiet) continue;
    ideas.push({
      key: `space-continue:${space.id}`,
      title: 'Pick a space back up',
      body: `Your “${space.name}” space ${hasRuns ? 'has been quiet for a while' : 'has no jobs yet'}.`,
      action: {
        type: 'job',
        goal: hasRuns
          ? `Continue the work in my “${space.name}” space.`
          : `Start the first job in my “${space.name}” space${space.description ? `: ${space.description}` : ''}`,
        kind: 'studio',
        spaceId: space.id,
      },
    });
    spaceIdeas += 1;
  }

  // 6. Low balance, with real work already done.
  const balance = await getInvictaCreditBalance(db, userId).catch(() => null);
  if (
    typeof balance === 'number' &&
    balance <= INVICTA_CREDIT_COSTS.studio_job &&
    Boolean(latestCompleted)
  ) {
    ideas.push({
      key: 'buy-credits',
      title: 'Your credit balance is low',
      body: 'Your balance no longer covers a full studio job. Plans and credit packs keep your work moving.',
      action: { type: 'link', href: '/store/apps/invicta', label: 'View plans and credits' },
    });
  }

  // Anything the customer already acted on or dismissed stays gone.
  const { data: actions } = await db
    .from('invicta_idea_actions')
    .select('idea_key')
    .eq('user_id', userId);
  const answered = new Set(((actions ?? []) as DbRow[]).map((row) => row.idea_key as string));
  return ideas.filter((idea) => !answered.has(idea.key));
}

export async function recordIdeaAction(
  db: SupabaseClient<any>,
  userId: string,
  ideaKey: string,
  action: 'acted' | 'dismissed',
  runId?: string | null,
): Promise<void> {
  const { error } = await db.from('invicta_idea_actions').insert({
    user_id: userId,
    idea_key: ideaKey,
    action,
    run_id: runId ?? null,
  });
  // Already recorded (unique user_id + idea_key): the idea is answered,
  // which is the state the caller wants — not an error.
  if (error && !isUniqueViolation(error)) {
    throw new Error(`Invicta idea action could not be recorded: ${error.message}`);
  }
}

