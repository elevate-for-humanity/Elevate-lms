import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { directInvictaJob, type InvictaJobKind } from './direct-job';
import {
  attachRunToGoal,
  getInvictaGoal,
  listInvictaFeed,
  listInvictaGoals,
  listInvictaIdeas,
  type InvictaFeedItem,
  type InvictaGoal,
  type InvictaIdea,
} from './hub';
import { decideInvictaPermission, getInvictaPermission } from './permissions';

/**
 * Invicta scheduled & proactive customer work (Dec 27, 2026) — a
 * schedule is the customer's standing order: work a goal, run a job,
 * or post my digest, daily or weekly, while they are away.
 *
 * Storage is public.invicta_schedules (migration 20261227170000).
 * The processor (processDueInvictaSchedules) rides the platform's
 * existing 5-minute cron carrier through the admin cron route
 * /api/cron/invicta-schedules — no new clock was built.
 *
 * Firing rules, all ledgered in invicta_schedule_runs:
 *   - The customer's schedules.fire permission decides first, in an
 *     automated context (Ask cannot be honored with nobody present,
 *     so Ask refuses here — recorded, never silent).
 *   - Job firings go through directInvictaJob itself, so access,
 *     entitlement, metering, and workspace-waiting behave exactly as
 *     if the customer had pressed the button: a parked waiting job
 *     is a successful firing (job_waiting), a gate refusal is
 *     denied_access with the gate's own words.
 *   - A goal schedule whose goal is gone pauses itself instead of
 *     looping forever.
 *   - next_run_at always advances by whole cadence steps past now —
 *     a processor outage produces one firing on recovery, never a
 *     burst of catch-up jobs.
 */

export type InvictaScheduleKind = 'goal' | 'job' | 'digest';
export type InvictaScheduleCadence = 'daily' | 'weekly';

export interface InvictaSchedule {
  id: string;
  kind: InvictaScheduleKind;
  title: string;
  goalId: string | null;
  prompt: string | null;
  jobKind: InvictaJobKind;
  cadence: InvictaScheduleCadence;
  nextRunAt: string;
  lastRunAt: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

const SCHEDULE_COLUMNS =
  'id, kind, title, goal_id, prompt, job_kind, cadence, next_run_at, last_run_at, enabled, created_at, updated_at';

type ScheduleRow = {
  id: string;
  kind: string;
  title: string;
  goal_id: string | null;
  prompt: string | null;
  job_kind: string;
  cadence: string;
  next_run_at: string;
  last_run_at: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

function normalizeSchedule(row: ScheduleRow): InvictaSchedule {
  return {
    id: row.id,
    kind: (['goal', 'job', 'digest'] as string[]).includes(row.kind)
      ? (row.kind as InvictaScheduleKind)
      : 'job',
    title: row.title,
    goalId: row.goal_id,
    prompt: row.prompt,
    jobKind: row.job_kind === 'browser' ? 'browser' : 'studio',
    cadence: row.cadence === 'weekly' ? 'weekly' : 'daily',
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    enabled: Boolean(row.enabled),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

const CADENCE_MS: Record<InvictaScheduleCadence, number> = {
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

/**
 * The next firing after `from`, advanced by whole cadence steps
 * until it is strictly after `now`. Pure; exported for tests.
 */
export function advanceScheduleTime(fromIso: string, cadence: InvictaScheduleCadence, now: Date): string {
  const step = CADENCE_MS[cadence];
  let next = new Date(fromIso).getTime();
  if (Number.isNaN(next)) next = now.getTime();
  if (next > now.getTime()) return new Date(next).toISOString();
  const steps = Math.floor((now.getTime() - next) / step) + 1;
  return new Date(next + steps * step).toISOString();
}

export interface InvictaScheduleInput {
  kind: InvictaScheduleKind;
  title: string;
  goalId?: string | null;
  prompt?: string | null;
  jobKind?: InvictaJobKind;
  cadence: InvictaScheduleCadence;
  firstRunAt: string;
}

const MAX_TITLE_LENGTH = 200;
const MAX_PROMPT_LENGTH = 4000;

/** Validate untrusted schedule input (route). Throws a customer-safe Error. */
export function validateInvictaScheduleInput(input: Record<string, unknown>): InvictaScheduleInput {
  const kind = input.kind;
  if (kind !== 'goal' && kind !== 'job' && kind !== 'digest') {
    throw new Error('Schedule kind must be goal, job, or digest.');
  }
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw new Error('A schedule needs a title.');
  if (title.length > MAX_TITLE_LENGTH) {
    throw new Error(`Schedule title is too long (max ${MAX_TITLE_LENGTH} characters).`);
  }
  if (input.cadence !== 'daily' && input.cadence !== 'weekly') {
    throw new Error('Schedule cadence must be daily or weekly.');
  }
  const firstRunAt = typeof input.firstRunAt === 'string' ? input.firstRunAt : '';
  const firstDate = new Date(firstRunAt);
  if (!firstRunAt || Number.isNaN(firstDate.getTime())) {
    throw new Error('A schedule needs a valid first run time.');
  }
  if (firstDate.getTime() > Date.now() + 8 * 24 * 60 * 60 * 1000) {
    throw new Error('The first run must be within the next 8 days.');
  }
  const goalId = typeof input.goalId === 'string' && input.goalId ? input.goalId : null;
  if (kind === 'goal' && !goalId) {
    throw new Error('A goal schedule needs the goal it works on.');
  }
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw new Error(`Schedule prompt is too long (max ${MAX_PROMPT_LENGTH} characters).`);
  }
  if (kind === 'job' && !prompt) {
    throw new Error('A job schedule needs the job it runs.');
  }
  const jobKind = input.jobKind === 'browser' ? 'browser' : 'studio';
  return {
    kind,
    title,
    goalId,
    prompt: prompt || null,
    jobKind,
    cadence: input.cadence,
    firstRunAt: firstDate.toISOString(),
  };
}

export async function listInvictaSchedules(
  db: SupabaseClient<any>,
  userId: string,
): Promise<InvictaSchedule[]> {
  const { data, error } = await db
    .from('invicta_schedules')
    .select(SCHEDULE_COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    throw new Error(`Invicta schedules could not be loaded: ${error.message}`);
  }
  return ((data ?? []) as ScheduleRow[]).map(normalizeSchedule);
}

export async function createInvictaSchedule(
  db: SupabaseClient<any>,
  userId: string,
  input: InvictaScheduleInput,
): Promise<InvictaSchedule> {
  if (input.kind === 'goal' && input.goalId) {
    const goal = await getInvictaGoal(db, userId, input.goalId);
    if (!goal) throw new Error('GOAL_NOT_FOUND');
  }
  const { data, error } = await db
    .from('invicta_schedules')
    .insert({
      user_id: userId,
      kind: input.kind,
      title: input.title,
      goal_id: input.goalId ?? null,
      prompt: input.prompt ?? null,
      job_kind: input.jobKind ?? 'studio',
      cadence: input.cadence,
      next_run_at: input.firstRunAt,
    })
    .select(SCHEDULE_COLUMNS)
    .single();
  if (error || !data) {
    throw new Error(`Invicta schedule could not be created: ${error?.message ?? 'unknown error'}`);
  }
  return normalizeSchedule(data as ScheduleRow);
}

export async function setInvictaScheduleEnabled(
  db: SupabaseClient<any>,
  userId: string,
  scheduleId: string,
  enabled: boolean,
): Promise<InvictaSchedule | null> {
  const { data, error } = await db
    .from('invicta_schedules')
    .update({ enabled, updated_at: new Date().toISOString() })
    .eq('id', scheduleId)
    .eq('user_id', userId)
    .select(SCHEDULE_COLUMNS)
    .maybeSingle();
  if (error) {
    throw new Error(`Invicta schedule could not be updated: ${error.message}`);
  }
  return data ? normalizeSchedule(data as ScheduleRow) : null;
}

export async function deleteInvictaSchedule(
  db: SupabaseClient<any>,
  userId: string,
  scheduleId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('invicta_schedules')
    .delete()
    .eq('id', scheduleId)
    .eq('user_id', userId)
    .select('id');
  if (error) {
    throw new Error(`Invicta schedule could not be deleted: ${error.message}`);
  }
  return Boolean(data && data.length > 0);
}

// ─── The digest ─────────────────────────────────────────────────────

export interface InvictaDigestInput {
  feed: InvictaFeedItem[];
  /** Goals as listInvictaGoals returns them — with their progress counts attached. */
  goals: Array<InvictaGoal & { progress: { total: number; completed: number } }>;
  ideas: InvictaIdea[];
  cadence: InvictaScheduleCadence;
}

/**
 * Compose the customer's digest from their own records — jobs,
 * credits, goal progress, current ideas. Deterministic and factual:
 * every sentence is a count or a title taken from the records, the
 * same honesty rule as the spoken site status. Pure; exported for
 * tests.
 */
export function composeInvictaDigest(input: InvictaDigestInput): { title: string; body: string } {
  const windowLabel = input.cadence === 'weekly' ? 'this week' : 'today';
  const completed = input.feed.filter((item) => item.kind === 'job_completed').length;
  const failed = input.feed.filter((item) => item.kind === 'job_failed').length;
  const started = input.feed.filter((item) => item.kind === 'job_started').length;

  const lines: string[] = [];
  if (started === 0 && completed === 0 && failed === 0) {
    lines.push(`No jobs ran ${windowLabel} — your workspace is quiet and ready when you are.`);
  } else {
    lines.push(
      `${windowLabel === 'today' ? 'Today' : 'This week'}: ${started} job${started === 1 ? '' : 's'} started, ${completed} completed${failed > 0 ? `, ${failed} needing attention` : ''}.`,
    );
  }
  const activeGoals = input.goals.filter((goal) => goal.status === 'active').slice(0, 3);
  for (const goal of activeGoals) {
    const { total, completed: done } = goal.progress;
    lines.push(
      total > 0
        ? `Goal “${goal.title}”: ${done} of ${total} attached jobs completed.`
        : `Goal “${goal.title}”: no jobs yet — it is ready for its first one.`,
    );
  }
  const topIdeas = input.ideas.slice(0, 2);
  for (const idea of topIdeas) {
    lines.push(`Idea: ${idea.title} — ${idea.body}`);
  }
  return {
    title: input.cadence === 'weekly' ? 'Your weekly Invicta digest' : 'Your daily Invicta digest',
    body: lines.join('\n'),
  };
}

// ─── The processor ──────────────────────────────────────────────────

type ScheduleRunOutcome =
  | 'job_created'
  | 'job_waiting'
  | 'denied_permission'
  | 'denied_access'
  | 'digest_posted'
  | 'failed';

async function recordScheduleRun(
  db: SupabaseClient<any>,
  schedule: InvictaSchedule & { userId: string },
  outcome: ScheduleRunOutcome,
  runId: string | null,
  detail: string | null,
): Promise<void> {
  const { error } = await db.from('invicta_schedule_runs').insert({
    schedule_id: schedule.id,
    user_id: schedule.userId,
    outcome,
    run_id: runId,
    detail,
  });
  if (error) {
    throw new Error(`Invicta schedule run could not be recorded: ${error.message}`);
  }
}

async function advanceSchedule(
  db: SupabaseClient<any>,
  schedule: InvictaSchedule & { userId: string },
  now: Date,
  pause = false,
): Promise<void> {
  const { error } = await db
    .from('invicta_schedules')
    .update({
      next_run_at: advanceScheduleTime(schedule.nextRunAt, schedule.cadence, now),
      last_run_at: now.toISOString(),
      enabled: pause ? false : schedule.enabled,
      updated_at: now.toISOString(),
    })
    .eq('id', schedule.id)
    .eq('user_id', schedule.userId);
  if (error) {
    throw new Error(`Invicta schedule could not be advanced: ${error.message}`);
  }
}

async function fireSchedule(
  db: SupabaseClient<any>,
  schedule: InvictaSchedule & { userId: string },
  now: Date,
): Promise<void> {
  const userId = schedule.userId;

  const mode = await getInvictaPermission(db, userId, 'schedules.fire');
  const decision = decideInvictaPermission(mode, { interactive: false });
  if (!decision.allowed) {
    await recordScheduleRun(
      db,
      schedule,
      'denied_permission',
      null,
      `Your schedules permission is set to ${mode}, so this firing did not start any work.`,
    );
    await advanceSchedule(db, schedule, now);
    return;
  }

  if (schedule.kind === 'digest') {
    const [feed, goals, ideas] = await Promise.all([
      listInvictaFeed(db, userId, 60),
      listInvictaGoals(db, userId),
      listInvictaIdeas(db, userId),
    ]);
    const digest = composeInvictaDigest({ feed, goals, ideas, cadence: schedule.cadence });
    const { error } = await db.from('invicta_feed_posts').insert({
      user_id: userId,
      kind: 'digest',
      title: digest.title,
      body: digest.body,
    });
    if (error) throw new Error(`Digest post could not be written: ${error.message}`);
    await recordScheduleRun(db, schedule, 'digest_posted', null, digest.title);
    await advanceSchedule(db, schedule, now);
    return;
  }

  let prompt = schedule.prompt ?? '';
  if (schedule.kind === 'goal') {
    const goal = schedule.goalId ? await getInvictaGoal(db, userId, schedule.goalId) : null;
    if (!goal || goal.status === 'archived') {
      await recordScheduleRun(
        db,
        schedule,
        'failed',
        null,
        'The goal this schedule worked on no longer exists, so the schedule has been paused.',
      );
      await advanceSchedule(db, schedule, now, true);
      return;
    }
    prompt =
      prompt ||
      (goal.detail ? `${goal.title} — ${goal.detail}` : goal.title);
  }
  if (!prompt) {
    await recordScheduleRun(db, schedule, 'failed', null, 'The schedule has no job to run.');
    await advanceSchedule(db, schedule, now);
    return;
  }

  const result = await directInvictaJob(db, userId, {
    goal: prompt.slice(0, 4000),
    kind: schedule.jobKind,
    requestId: crypto.randomUUID(),
  });
  if (result.ok === true) {
    if (schedule.kind === 'goal' && schedule.goalId) {
      await attachRunToGoal(db, userId, schedule.goalId, result.runId).catch(() => null);
    }
    await recordScheduleRun(db, schedule, 'job_created', result.runId, null);
  } else if (result.waiting && result.runId) {
    if (schedule.kind === 'goal' && schedule.goalId) {
      await attachRunToGoal(db, userId, schedule.goalId, result.runId).catch(() => null);
    }
    await recordScheduleRun(
      db,
      schedule,
      'job_waiting',
      result.runId,
      result.error ?? 'The job is waiting for a workspace connection.',
    );
  } else {
    await recordScheduleRun(
      db,
      schedule,
      result.status === 403 || result.status === 402 ? 'denied_access' : 'failed',
      result.runId ?? null,
      result.error ?? 'The job could not be started.',
    );
  }
  await advanceSchedule(db, schedule, now);
}

export interface InvictaScheduleProcessResult {
  due: number;
  fired: number;
  failures: number;
}

/**
 * Fire every due schedule (oldest first, bounded per pass). One
 * schedule's failure is recorded against that schedule and never
 * stops the sweep.
 */
export async function processDueInvictaSchedules(
  db: SupabaseClient<any>,
  limit = 25,
): Promise<InvictaScheduleProcessResult> {
  const now = new Date();
  const { data, error } = await db
    .from('invicta_schedules')
    .select(`${SCHEDULE_COLUMNS}, user_id`)
    .eq('enabled', true)
    .lte('next_run_at', now.toISOString())
    .order('next_run_at', { ascending: true })
    .limit(limit);
  if (error) {
    throw new Error(`Due Invicta schedules could not be loaded: ${error.message}`);
  }
  const rows = (data ?? []) as Array<ScheduleRow & { user_id: string }>;
  let fired = 0;
  let failures = 0;
  for (const row of rows) {
    const schedule = { ...normalizeSchedule(row), userId: row.user_id };
    try {
      await fireSchedule(db, schedule, now);
      fired += 1;
    } catch (err) {
      failures += 1;
      await recordScheduleRun(
        db,
        schedule,
        'failed',
        null,
        err instanceof Error ? err.message : 'The schedule firing failed.',
      ).catch(() => null);
      await advanceSchedule(db, schedule, now).catch(() => null);
    }
  }
  return { due: rows.length, fired, failures };
}

