/**
 * PROVIDER FAILURE LEDGER (register #107)
 *
 * External provider failures must never degrade a learner-facing surface
 * invisibly. Before this helper, lib/learner/career-matches.ts swallowed
 * every USAJobs failure with `.catch(() => [])`: a dead USAJobs key would
 * have silently reduced career matching to the imported feed forever,
 * with no trace anywhere. (The keys were verified live on Dec 24, 2026 —
 * this ledger exists so the NEXT failure is seen, not discovered.)
 *
 * recordProviderFailure writes one admin_alerts row per provider per
 * dedupe window (default 60 minutes), so a hot failure path cannot flood
 * the alert table. It never throws: it runs on failure paths, and a
 * ledgering failure must not take the caller down with it — it logs at
 * error level instead.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

export interface ProviderFailureInput {
  /** Stable provider key, e.g. 'usajobs'. */
  provider: string;
  /** Where the failure occurred, e.g. 'career_match_search'. */
  operation: string;
  error: unknown;
  /** Human-readable consequence, e.g. what the surface degraded to. */
  impact: string;
  userId?: string;
  dedupeWindowMinutes?: number;
}

export async function recordProviderFailure(
  db: SupabaseClient,
  input: ProviderFailureInput,
): Promise<void> {
  const message = input.error instanceof Error ? input.error.message : String(input.error);
  try {
    const windowMinutes = input.dedupeWindowMinutes ?? 60;
    const since = new Date(Date.now() - windowMinutes * 60_000).toISOString();
    const { data: existing } = await db
      .from('admin_alerts')
      .select('id')
      .eq('alert_type', 'provider_failure')
      .eq('resolved', false)
      .gte('created_at', since)
      .filter('metadata->>provider', 'eq', input.provider)
      .limit(1);
    if (existing?.length) return;

    const { error: insertError } = await db.from('admin_alerts').insert({
      alert_type: 'provider_failure',
      severity: 'warning',
      message: `${input.provider} failed during ${input.operation}: ${message}. ${input.impact}`,
      metadata: {
        provider: input.provider,
        operation: input.operation,
        error: message,
        user_id: input.userId ?? null,
        recorded_at: new Date().toISOString(),
      },
    });
    if (insertError) throw insertError;
  } catch (ledgerError) {
    logger.error(
      '[provider-failure-ledger] Could not record provider failure',
      ledgerError instanceof Error ? ledgerError : new Error(String(ledgerError)),
      { provider: input.provider, operation: input.operation, originalError: message },
    );
  }
}
