import { INVICTA_CUSTOMER_RUN_FILTER } from './customer-run-scope';
import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { getInvictaAccess } from './access';
import { getInvictaCreditBalance } from './credits';
import { getInvictaWorkspace } from './provisioning';

/**
 * Invicta spoken site status (Dec 25, 2026) — the facts and the spoken
 * rendering behind "What's going on with my site?".
 *
 * Every fact here is read from the customer's own production records:
 * their subscription/access row, their credit wallet, their workspace
 * row, and their own studio runs (steps + the run's event ledger).
 * Nothing is synthesized: a field the records do not carry is simply
 * not said. The renderer is a pure function of the facts so the exact
 * words a customer hears are pinned by unit tests.
 */

export type InvictaSiteStatusFacts = {
  accessStatus: string;
  creditBalance: number | null;
  workspace: {
    status: string;
    ready: boolean;
    githubConnected: boolean;
    githubRepoFullName: string | null;
    supabaseConnected: boolean;
    supabaseProjectName: string | null;
  } | null;
  jobCount: number;
  activeJob: {
    goal: string;
    currentStepName: string | null;
    currentStepIndex: number | null;
    stepTotal: number;
  } | null;
  latestJob: {
    goal: string;
    status: string;
    stepsCompleted: number;
    stepsTotal: number;
    previewUrl: string | null;
    lastEventMessage: string | null;
  } | null;
};

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'canceled']);

/** Keep a goal readable in one spoken breath. */
function spokenGoal(goal: string): string {
  const clean = goal.replace(/\s+/g, ' ').trim();
  return clean.length > 90 ? `${clean.slice(0, 87).trimEnd()}…` : clean;
}

export function renderInvictaSiteStatusText(facts: InvictaSiteStatusFacts): string {
  const sentences: string[] = ["Here's what's going on with your site."];

  if (!facts.workspace) {
    sentences.push('Your workspace has not been created yet, so no jobs can run.');
  } else if (facts.workspace.ready) {
    const repo = facts.workspace.githubRepoFullName
      ? ` Your GitHub repository is ${facts.workspace.githubRepoFullName}.`
      : '';
    const project = facts.workspace.supabaseProjectName
      ? ` Your Supabase project is ${facts.workspace.supabaseProjectName}.`
      : '';
    sentences.push(`Your workspace is connected and ready.${repo}${project}`);
  } else {
    const missing: string[] = [];
    if (!facts.workspace.githubConnected) missing.push('your GitHub repository is not connected yet');
    if (!facts.workspace.supabaseConnected) missing.push('your Supabase project is not connected yet');
    if (missing.length === 0) {
      sentences.push(
        facts.workspace.status === 'provisioning'
          ? 'Your workspace is still being set up in your accounts.'
          : 'Your workspace is not ready yet.',
      );
    } else {
      sentences.push(`Your workspace is not ready: ${missing.join(', and ')}.`);
    }
  }

  if (facts.activeJob) {
    const step =
      facts.activeJob.currentStepName && facts.activeJob.currentStepIndex
        ? ` It is on step ${facts.activeJob.currentStepIndex} of ${facts.activeJob.stepTotal}: ${facts.activeJob.currentStepName}.`
        : '';
    sentences.push(`A job is running right now: "${spokenGoal(facts.activeJob.goal)}".${step}`);
  } else if (facts.latestJob) {
    const job = facts.latestJob;
    if (job.status === 'completed') {
      sentences.push(
        `Your most recent job, "${spokenGoal(job.goal)}", is finished — ${job.stepsCompleted} of ${job.stepsTotal} steps completed.`,
      );
      if (job.previewUrl) sentences.push('Its preview is live, linked on your screen.');
    } else if (job.status === 'failed') {
      sentences.push(
        `Your most recent job, "${spokenGoal(job.goal)}", stopped before finishing — ${job.stepsCompleted} of ${job.stepsTotal} steps completed.`,
      );
      if (job.lastEventMessage) sentences.push(`The last thing recorded was: ${job.lastEventMessage}`);
    } else if (job.status === 'canceled') {
      sentences.push(`Your most recent job, "${spokenGoal(job.goal)}", was canceled.`);
    } else {
      sentences.push(
        `Your most recent job, "${spokenGoal(job.goal)}", is ${job.status} — ${job.stepsCompleted} of ${job.stepsTotal} steps completed so far.`,
      );
    }
  } else if (facts.jobCount === 0) {
    sentences.push("You haven't run a job yet. Say the word and I'll start your first one.");
  }

  if (typeof facts.creditBalance === 'number') {
    sentences.push(
      `You have ${facts.creditBalance} credit${facts.creditBalance === 1 ? '' : 's'}${
        facts.accessStatus === 'trial' ? ' on your free trial' : ''
      }.`,
    );
  }

  return sentences.join(' ');
}

type RunRow = {
  id: string;
  goal: string;
  status: string;
  preview_url: string | null;
  created_at: string;
};

export async function getInvictaSiteStatus(
  db: SupabaseClient<any>,
  userId: string,
  supabase: SupabaseClient<any>,
): Promise<{ facts: InvictaSiteStatusFacts; text: string }> {
  const [access, creditBalance, workspace, runsResult] = await Promise.all([
    getInvictaAccess(userId, supabase).catch(() => null),
    getInvictaCreditBalance(db, userId).catch(() => null),
    getInvictaWorkspace(db, userId).catch(() => null),
    db
      .from('studio_runs')
      .select('id, goal, status, preview_url, created_at')
      .eq('user_id', userId)
      .or(INVICTA_CUSTOMER_RUN_FILTER)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  const runs = (runsResult.data ?? []) as RunRow[];
  const activeRun = runs.find((run) => !TERMINAL_RUN_STATUSES.has(run.status)) ?? null;
  const latestRun = runs[0] ?? null;

  const focusRunIds = [...new Set([activeRun?.id, latestRun?.id].filter(Boolean))] as string[];
  let activeJob: InvictaSiteStatusFacts['activeJob'] = null;
  let latestJob: InvictaSiteStatusFacts['latestJob'] = null;

  if (focusRunIds.length > 0) {
    const [{ data: stepRows }, { data: eventRows }] = await Promise.all([
      db
        .from('studio_run_steps')
        .select('run_id, ordinal, name, status')
        .in('run_id', focusRunIds)
        .order('ordinal', { ascending: true }),
      latestRun
        ? db
            .from('studio_run_events')
            .select('run_id, message, created_at')
            .eq('run_id', latestRun.id)
            .order('id', { ascending: false })
            .limit(1)
        : Promise.resolve({ data: [] as Array<{ run_id: string; message: string }> }),
    ]);

    const stepsByRun = new Map<string, Array<{ ordinal: number; name: string; status: string }>>();
    for (const step of (stepRows ?? []) as Array<{
      run_id: string;
      ordinal: number;
      name: string;
      status: string;
    }>) {
      const list = stepsByRun.get(step.run_id) ?? [];
      list.push(step);
      stepsByRun.set(step.run_id, list);
    }
    const completedCount = (runId: string) =>
      (stepsByRun.get(runId) ?? []).filter(
        (step) => step.status === 'verified' || step.status === 'skipped',
      ).length;

    if (activeRun) {
      const steps = stepsByRun.get(activeRun.id) ?? [];
      const current = steps.find(
        (step) => step.status === 'running' || step.status === 'verifying',
      );
      activeJob = {
        goal: activeRun.goal,
        currentStepName: current?.name ?? null,
        currentStepIndex: current ? current.ordinal + 1 : null,
        stepTotal: steps.length,
      };
    }
    if (latestRun) {
      const lastEvent = ((eventRows ?? []) as Array<{ run_id: string; message: string }>)[0];
      latestJob = {
        goal: latestRun.goal,
        status: latestRun.status,
        stepsCompleted: completedCount(latestRun.id),
        stepsTotal: (stepsByRun.get(latestRun.id) ?? []).length,
        previewUrl: latestRun.preview_url,
        lastEventMessage: lastEvent?.message ?? null,
      };
    }
  }

  const facts: InvictaSiteStatusFacts = {
    accessStatus: access?.status ?? 'unknown',
    creditBalance,
    workspace: workspace
      ? {
          status: workspace.status,
          ready:
            workspace.status === 'ready' &&
            workspace.github_connected &&
            workspace.supabase_connected &&
            Boolean(workspace.github_repo_full_name) &&
            Boolean(workspace.supabase_project_ref),
          githubConnected: workspace.github_connected,
          githubRepoFullName: workspace.github_repo_full_name,
          supabaseConnected: workspace.supabase_connected,
          supabaseProjectName: workspace.supabase_project_name,
        }
      : null,
    jobCount: runs.length,
    activeJob,
    latestJob,
  };

  return { facts, text: renderInvictaSiteStatusText(facts) };
}
