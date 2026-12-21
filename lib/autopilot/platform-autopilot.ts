import 'server-only';

import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { getPlatformHealth } from '@/lib/platform/platform-health';
import { emitEvent } from '@/lib/platform/events';
import { reconcileApplicationRemediations } from '@/lib/automation/reconcile-application-remediations';
import { runAgentQueueDrain } from '@/lib/autopilot/agent-queue-drain';

export type AutopilotTickResult = {
  ok: boolean;
  checks: string[];
  actions: string[];
  errors: string[];
};

/**
 * Production autopilot tick: monitor + lightweight autonomous actions.
 * Called from /api/cron/autopilot-tick (GitHub cron).
 */
export async function runPlatformAutopilotTick(): Promise<AutopilotTickResult> {
  const checks: string[] = [];
  const actions: string[] = [];
  const errors: string[] = [];

  try {
    const health = await getPlatformHealth();
    checks.push(`platform_health:${health.overall ?? 'unknown'}`);

    const db = await requireAdminClient();

    try {
      const {tickParisCodeRepairs}=await import('@/lib/ai/runtime/code-repair');
      const repair=await tickParisCodeRepairs();
      checks.push(`paris_code_repair_enabled:${repair.enabled}`);
      if(repair.dispatched)actions.push(`paris_code_repair_dispatched:${repair.dispatched}`);
    } catch { errors.push('paris_code_repair_tick_failed'); }

    const now = new Date();
    const inThreeDays = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();

    const { data: expiringTrials } = await db
      .from('managed_licenses')
      .select('id, organization_id, trial_ends_at')
      .eq('tier', 'trial')
      .eq('status', 'active')
      .lte('trial_ends_at', inThreeDays)
      .limit(50);

    checks.push(`expiring_trials:${expiringTrials?.length ?? 0}`);

    for (const license of expiringTrials ?? []) {
      try {
        await db.from('operator_tasks').insert({
          workspace_id: null,
          task_type: 'trial_conversion_nudge',
          status: 'queued',
          prompt: `Trial ending soon for organization ${license.organization_id}. Send conversion email and surface upgrade CTA.`,
          metadata: {
            organization_id: license.organization_id,
            trial_ends_at: license.trial_ends_at,
            autopilot: true,
          },
        } as Record<string, unknown>);
        actions.push(`queued_trial_nudge:${license.organization_id}`);
      } catch (e) {
        errors.push(`trial_nudge_failed:${license.organization_id}`);
        logger.warn('[autopilot] trial nudge failed', e);
      }
    }

    const { data: staleWorkspaces } = await db
      .from('customer_workspaces')
      .select('id, slug, status, updated_at')
      .eq('status', 'provisioning')
      .lt('updated_at', new Date(now.getTime() - 30 * 60 * 1000).toISOString())
      .limit(20);

    checks.push(`stale_provisioning:${staleWorkspaces?.length ?? 0}`);

    for (const ws of staleWorkspaces ?? []) {
      try {
        await db.from('provisioning_jobs').insert({
          job_type: 'workspace_provision',
          correlation_id: `autopilot:workspace:${ws.id}`,
          tenant_id: null,
          payload: { workspace_id: ws.id, slug: ws.slug, organization_id: null },
          status: 'queued',
          run_at: new Date().toISOString(),
        } as Record<string, unknown>);
        actions.push(`requeued_workspace:${ws.slug}`);
      } catch {
        errors.push(`requeue_failed:${ws.id}`);
      }
    }

    try {
      const remediation = await reconcileApplicationRemediations(db, 50);
      checks.push(`application_remediation_checked:${remediation.checked}`);
      for (const [outcome, count] of Object.entries(remediation.outcomes)) {
        if (count > 0) actions.push(`application_remediation_${outcome}:${count}`);
      }
      if (remediation.outcomes.failed) {
        errors.push(`application_remediation_failed:${remediation.outcomes.failed}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'application_remediation_failed';
      errors.push(`application_remediation_failed:${message}`);
      logger.warn('[autopilot] application remediation reconciliation failed', { error: message });
    }

    // Agent queue drain: Lizzy's production queue, the unified
    // four-agent surface, and stale Studio task recovery, through the
    // shared runner (lib/autopilot/agent-queue-drain.ts). The queue
    // itself is event-driven — task inserts fire the same runner
    // immediately (lib/autopilot/agent-queue-trigger.ts and the
    // ai_tasks database trigger) — so this daily tick is only a
    // backstop here, and keeps reporting the drain's results in its
    // own checks/actions/errors shape.
    const drain = await runAgentQueueDrain(db);
    if (drain.lizzy) {
      checks.push(`lizzy_tasks_claimed:${drain.lizzy.claimed}`);
      if (drain.lizzy.completed) actions.push(`lizzy_tasks_completed:${drain.lizzy.completed}`);
      // Fold union: per-task failures are recorded on task rows; they must
      // not fail the whole autopilot tick (ai-lanes lane, 2026-12-12).
      if (drain.lizzy.failed) checks.push(`lizzy_tasks_failed:${drain.lizzy.failed}`);
      if (drain.lizzy.blocked) checks.push(`lizzy_tasks_blocked:${drain.lizzy.blocked}`);
    }
    if (drain.unified) {
      checks.push(`unified_tasks_claimed:${drain.unified.claimed}`);
      if (drain.unified.completed) actions.push(`unified_tasks_completed:${drain.unified.completed}`);
      if (drain.unified.incomplete) errors.push(`unified_tasks_incomplete:${drain.unified.incomplete}`);
      if (drain.unified.failed) errors.push(`unified_tasks_failed:${drain.unified.failed}`);
    }
    if (drain.staleRecovered !== null) {
      checks.push(`stale_studio_tasks_recovered:${drain.staleRecovered}`);
      if (drain.staleRecovered) actions.push(`closed_stale_studio_tasks:${drain.staleRecovered}`);
      // Retired provider tasks are historical evidence, not scheduler work.
    }
    for (const stageError of drain.errors) {
      if (stageError.stage === 'lizzy') {
        errors.push(`lizzy_drain_failed:${stageError.message}`);
        logger.warn('[autopilot] Lizzy engine drain failed', { error: stageError.message });
      } else if (stageError.stage === 'unified') {
        errors.push(`unified_drain_failed:${stageError.message}`);
        logger.warn('[autopilot] unified task drain failed', { error: stageError.message });
      } else {
        errors.push(`engineering_reconcile_failed:${stageError.message}`);
        logger.warn('[autopilot] engineering reconciliation failed', { error: stageError.message });
      }
    }

    await emitEvent('autopilot.tick_complete', 'system', {
      severity: errors.length ? 'warning' : 'info',
      actor_type: 'cron',
      payload: {
        checks, actions, errorCount: errors.length,
        errorCodes: errors.map((error) => {
          const code = error.split(':')[0];
          return /^[a-z][a-z0-9_]{0,79}$/.test(code) ? code : 'autopilot_tick_failed';
        }),
      },
    });

    return { ok: errors.length === 0, checks, actions, errors };
  } catch (err) {
    logger.error('[autopilot] tick failed', err instanceof Error ? err : new Error(String(err)));
    return {
      ok: false,
      checks,
      actions,
      errors: [...errors, err instanceof Error ? err.message : 'tick_failed'],
    };
  }
}
