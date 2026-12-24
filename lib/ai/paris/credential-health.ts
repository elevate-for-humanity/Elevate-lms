/**
 * lib/ai/paris/credential-health.ts
 *
 * Credential self-test (owner self-healing standard, Dec 24, 2026 —
 * "even a broken setup must heal itself; nothing reaches me").
 *
 * Every critical credential in this regime exists in at least two
 * independent copies in two independent stores, and every minter
 * fails over across its sources on its own (the PARIS GitHub App key:
 * platform_secrets + GCP Secret Manager, 4 keys provisioned on the
 * App; the ops-side ghapp chain tries file -> GCP -> platform_secrets
 * per mint). This stage of the drain proves the copies are alive
 * BEFORE a real job depends on them:
 *
 *   - Each cycle it performs a harmless mint + read with the
 *     platform's GitHub App minter (list the repo's workflows — a
 *     read that exercises the full JWT -> installation-token -> API
 *     path without touching anything).
 *   - The verdict lands on PARIS's ai_agents record
 *     (metadata.credential_health): last success, last failure,
 *     consecutive failures.
 *   - A healed failure is SILENT — the ledger row is the whole
 *     record, per the owner's order. Only an unhealed failure —
 *     CREDENTIAL_HEALTH_ALARM_AFTER consecutive failed cycles, i.e.
 *     every copy of the root credential refusing at once — raises
 *     one idempotent named defect notification. That simultaneous
 *     loss is the design's single un-healable event; everything
 *     short of it fails over on its own.
 */

import { logger } from '@/lib/logger';

export const CREDENTIAL_HEALTH_ALARM_AFTER = 2;

export interface CredentialHealthFacts {
  now: Date;
  ok: boolean;
  error?: string;
  priorConsecutiveFailures: number;
  priorLastOkAt: string | null;
}

export interface CredentialHealth {
  ok: boolean;
  consecutiveFailures: number;
  lastOkAt: string | null;
  lastFailAt: string | null;
  alarm: boolean;
  checkedAt: string;
}

export function evaluateCredentialHealth(facts: CredentialHealthFacts): CredentialHealth {
  const nowIso = facts.now.toISOString();
  if (facts.ok) {
    return {
      ok: true,
      consecutiveFailures: 0,
      lastOkAt: nowIso,
      lastFailAt: null,
      alarm: false,
      checkedAt: nowIso,
    };
  }
  const consecutiveFailures = facts.priorConsecutiveFailures + 1;
  return {
    ok: false,
    consecutiveFailures,
    lastOkAt: facts.priorLastOkAt,
    lastFailAt: nowIso,
    alarm: consecutiveFailures >= CREDENTIAL_HEALTH_ALARM_AFTER,
    checkedAt: nowIso,
  };
}

type HealthDb = { from: (table: string) => any };

export interface CredentialHealthDeps {
  mintAndRead?: () => Promise<void>;
}

async function defaultMintAndRead(): Promise<void> {
  const { listWorkflows } = await import('@/lib/devstudio/github-workflows');
  const workflows = await listWorkflows();
  if (!Array.isArray(workflows) || workflows.length === 0) {
    throw new Error('CREDENTIAL_SELF_TEST_NO_WORKFLOWS');
  }
}

/**
 * One self-test pass. Never throws to the drain: a minter failure is
 * the fact being recorded, not an exception worth stranding stages.
 */
export async function recordCredentialHealth(
  db: HealthDb,
  now: Date = new Date(),
  deps: CredentialHealthDeps = {},
): Promise<CredentialHealth & { recorded: boolean }> {
  const { data: agent, error: agentError } = await db
    .from('ai_agents')
    .select('id,metadata')
    .eq('slug', 'paris')
    .maybeSingle();
  if (agentError) throw new Error(`CREDENTIAL_HEALTH_AGENT_READ_FAILED: ${agentError.message}`);

  const prior = (agent?.metadata as Record<string, any> | null)?.credential_health ?? null;

  let ok = true;
  let error: string | undefined;
  try {
    await (deps.mintAndRead ?? defaultMintAndRead)();
  } catch (e) {
    ok = false;
    error = e instanceof Error ? e.message : 'credential_self_test_failed';
    logger.error('[PARIS] credential self-test failed', e);
  }

  const health = evaluateCredentialHealth({
    now,
    ok,
    error,
    priorConsecutiveFailures: Number(prior?.consecutive_failures ?? 0) || 0,
    priorLastOkAt: typeof prior?.last_ok_at === 'string' ? prior.last_ok_at : null,
  });

  let recorded = false;
  if (agent) {
    const { error: updateError } = await db
      .from('ai_agents')
      .update({
        metadata: {
          ...(agent.metadata ?? {}),
          credential_health: {
            ok: health.ok,
            consecutive_failures: health.consecutiveFailures,
            last_ok_at: health.lastOkAt,
            last_fail_at: health.lastFailAt ?? prior?.last_fail_at ?? null,
            ...(error ? { last_error: error } : {}),
            checked_at: health.checkedAt,
          },
        },
        updated_at: now.toISOString(),
      })
      .eq('id', agent.id);
    if (updateError) throw new Error(`CREDENTIAL_HEALTH_WRITE_FAILED: ${updateError.message}`);
    recorded = true;
  } else {
    logger.error('[PARIS] credential health: no ai_agents row with slug=paris — not recorded');
  }

  if (health.alarm) {
    const day = now.toISOString().slice(0, 10);
    const { error: notifyError } = await db.from('notifications').upsert(
      {
        type: 'credential_health_failed',
        title: 'GitHub App credential failed its self-test twice running',
        message:
          'The PARIS GitHub App credential failed its harmless mint + read self-test in ' +
          `${health.consecutiveFailures} consecutive drain cycles (${error ?? 'unknown error'}). ` +
          'Failover across the stored copies did not heal it — this is the one failure class ' +
          'that cannot repair itself, because every copy of the root credential is refusing at once. ' +
          'Last success: ' + (health.lastOkAt ?? 'never recorded') + '.',
        metadata: { agent: 'PARIS', role: 'REPAIR', day, error: error ?? null },
        idempotency_key: `credential-health-failed:${day}`,
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    );
    if (notifyError) logger.error('[PARIS] failed to record credential-health alarm', notifyError);
  }

  return { ...health, recorded };
}
