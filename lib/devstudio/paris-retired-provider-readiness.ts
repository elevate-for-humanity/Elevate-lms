import 'server-only';

import {getRuntimeReadiness} from '@/lib/health/service-health';
import {retiredProbeTestStatus} from './own-engine/probe-status';

/** Compatibility diagnostic for the retired provider. Read no credentials,
 * contact no provider, and preserve historical authorization receipts. */
export async function probeRetiredProviderReadiness() {
  const runtime = getRuntimeReadiness();
  return {
    diagnosticVersion: 2,
    provider: 'openhands',
    status: 'retired',
    verified: false,
    retired: true,
    readOnly: true,
    agentStarted: false,
    credentialRead: false,
    providerRequestMade: false,
    writeAuthority: 'not_exercised',
    commit: runtime.commit,
    revision: runtime.revision,
    engineeringProvider: 'elevate-owned',
  };
}

/**
 * Record a probe outcome on platform_secrets.OPENHANDS_API_KEY (PR3, #2524).
 * Only test_status/last_tested are written — the encrypted value is never
 * read or touched. A recording failure never masks the probe outcome.
 * The admin client is imported lazily so the read-only probe path (and its
 * existing tests) never loads the database client.
 */
export async function recordRetiredProviderProbeResult(result: {
  verified: boolean;
  status: string;
}): Promise<{ recorded: boolean; testStatus: 'ok' | 'error' | 'not_tested' }> {
  // Retirement is not a new failed credential test. Do not overwrite the
  // last real authorization evidence or require a database read for this case.
  if (result.status === 'retired') return { recorded: false, testStatus: 'not_tested' };
  const testStatus = retiredProbeTestStatus(result);
  try {
    const { requireAdminClient } = await import('@/lib/supabase/admin');
    const db = await requireAdminClient();
    const { error } = await db
      .from('platform_secrets')
      .update({ test_status: testStatus, last_tested: new Date().toISOString() })
      .eq('key', 'OPENHANDS_API_KEY');
    return { recorded: !error, testStatus };
  } catch {
    return { recorded: false, testStatus };
  }
}

/** Retained for historical callers; retirement performs no provider or DB work. */
export async function probeAndRecordRetiredProviderReadiness() {
  const probe = await probeRetiredProviderReadiness();
  const { recorded, testStatus } = await recordRetiredProviderProbeResult(probe);
  return { ...probe, probeRecorded: recorded, probeTestStatus: testStatus };
}
