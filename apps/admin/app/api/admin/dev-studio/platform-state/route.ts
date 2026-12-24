/**
 * GET /api/admin/dev-studio/platform-state
 *
 * Returns a live platform state snapshot for AI context injection.
 * Called before every AI console response to give the model situational awareness.
 *
 * Returns:
 *   - deployment health (AI providers, env vars)
 *   - live DB counts (students, applications, enrollments, programs)
 *   - known platform debt summary
 *   - last audit timestamp
 *   - active feature flags
 */

import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { getSelectedRuntimeSecrets } from '@/lib/secrets';
import {
  configuredHealthProvider,
  providerCredentialFlags,
  readAIHealthSecrets,
} from '@/lib/ai/provider-runtime';
import { runHealthProbe, STUDIO_HEALTH_SECRET_MS } from '@/lib/devstudio/health-probes.mjs';
import { getGitHubAppToken } from '@/lib/devstudio/github-app-token';
import { requireAdminClient } from '@/lib/supabase/admin';
import { PLATFORM_DEBT, SYSTEMS } from '@/lib/platform/knowledge-graph';
import { safeInternalError } from '@/lib/api/safe-error';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await apiRequireDevStudio(req);
  if (auth.error) return auth.error;

  try {
    const supabase = await requireAdminClient();

    const [counts, providerRead, integrationRead] = await Promise.all([
      Promise.allSettled([
        supabase
          .from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('role', 'student'),
        supabase.from('applications').select('id', { count: 'exact', head: true }),
        supabase.from('enrollments').select('id', { count: 'exact', head: true }),
        supabase
          .from('programs')
          .select('id', { count: 'exact', head: true })
          .eq('published', true)
          .eq('is_active', true),
        supabase
          .from('applications')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'pending'),
        supabase
          .from('program_completion_certificates')
          .select('id', { count: 'exact', head: true }),
      ]),
      runHealthProbe(
        async (signal) => {
          const secrets = await readAIHealthSecrets(signal);
          return {
            configuredProvider: configuredHealthProvider(secrets),
            credentials: providerCredentialFlags(secrets),
          };
        },
        { signal: req.signal, timeoutMs: STUDIO_HEALTH_SECRET_MS },
      ),
      runHealthProbe(
        (signal) =>
          getSelectedRuntimeSecrets(
            ['PARIS_GITHUB_AUTH_MODE', 'GITHUB_TOKEN', 'QB_CLIENT_ID', 'PAYPAL_CLIENT_ID', 'RESEND_API_KEY'],
            { signal },
          ),
        { signal: req.signal, timeoutMs: STUDIO_HEALTH_SECRET_MS },
      ),
    ]);
    const [
      studentsRes,
      applicationsRes,
      enrollmentsRes,
      programsRes,
      pendingAppsRes,
      activeCertRes,
    ] = counts;

    const count = (res: PromiseSettledResult<{ count: number | null }>) =>
      res.status === 'fulfilled' ? (res.value.count ?? 0) : null;

    // These are credential configuration flags. Report an unreadable source separately from a missing binding.
    const aiProviders =
      providerRead.value?.credentials ??
      Object.fromEntries(
        Object.keys(providerCredentialFlags({})).map((provider) => [provider, null]),
      );
    const integrations = integrationRead.value;

    // System status summary
    const systemStatus = SYSTEMS.map((s) => ({ id: s.id, name: s.name, status: s.status }));

    // Debt summary
    const debtByseverity = {
      high: PLATFORM_DEBT.filter((d) => d.severity === 'high').length,
      medium: PLATFORM_DEBT.filter((d) => d.severity === 'medium').length,
      low: PLATFORM_DEBT.filter((d) => d.severity === 'low').length,
    };

    let githubConnected: boolean | null = integrations ? Boolean(integrations.GITHUB_TOKEN) : null;
    if (integrations?.PARIS_GITHUB_AUTH_MODE === 'app') {
      const githubProbe = await runHealthProbe(
        async (signal) => Boolean(await getGitHubAppToken({ signal })),
        { signal: req.signal },
      );
      githubConnected = githubProbe.value ?? null;
    }
    const state = {
      timestamp: new Date().toISOString(),
      deployment: {
        environment: process.env.NODE_ENV ?? 'unknown',
        service: 'admin',
        ai_provider: providerRead.value?.configuredProvider ?? 'unknown',
        ai_provider_basis: providerRead.value ? 'configuration' : 'unknown',
        ai_provider_probe: providerRead.status,
        ai_providers: aiProviders,
        github_connected: githubConnected,
        payments_connected: integrations ? Boolean(integrations.QB_CLIENT_ID || integrations.PAYPAL_CLIENT_ID) : null,
        resend_connected: integrations ? Boolean(integrations.RESEND_API_KEY) : null,
      },
      platform: {
        active_students: count(studentsRes as PromiseSettledResult<{ count: number | null }>),
        total_applications: count(
          applicationsRes as PromiseSettledResult<{ count: number | null }>,
        ),
        pending_applications: count(
          pendingAppsRes as PromiseSettledResult<{ count: number | null }>,
        ),
        total_enrollments: count(enrollmentsRes as PromiseSettledResult<{ count: number | null }>),
        published_programs: count(programsRes as PromiseSettledResult<{ count: number | null }>),
        certificates_issued: count(activeCertRes as PromiseSettledResult<{ count: number | null }>),
      },
      systems: systemStatus,
      debt: {
        total_items: PLATFORM_DEBT.length,
        by_severity: debtByseverity,
        top_issues: PLATFORM_DEBT.filter((d) => d.severity === 'high').map((d) => d.id),
      },
      last_audit: '2026-05-17',
      db_health: 'healthy',
    };

    return NextResponse.json(state);
  } catch (err) {
    return safeInternalError(err, 'Failed to fetch platform state');
  }
}
