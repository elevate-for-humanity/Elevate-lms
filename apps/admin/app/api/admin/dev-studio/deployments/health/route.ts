import { NextRequest } from 'next/server';
import { getGitHubAppToken } from '@/lib/devstudio/github-app-token';

import { buildCapabilityHealth } from '@/lib/devstudio/capability-health';
import { capabilityHealthResponse } from '@/lib/devstudio/health-response';
import { resolveServiceHealthTargets } from '@/lib/devstudio/service-endpoints';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const GOOGLE_PROJECT = 'elegant-racer-299721';

export async function GET(request: NextRequest) {
  return capabilityHealthResponse(request, async () => {
    // Targets are resolved from config (env override -> canonical domain),
    // never literal Cloud Run service URLs: a recreated service changes its
    // run.app hash but not its canonical domain. See lib/devstudio/service-endpoints.ts.
    const services = resolveServiceHealthTargets();
    const results = await Promise.all(services.map(async ({ name, url, source }) => {
      try {
        const response = await fetch(url + '/api/health', {
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        });
        const body = await response.json().catch(() => null) as { healthy?: boolean; commit?: string } | null;
        const passed = response.ok && body?.healthy === true;
        return {
          name: 'google-cloud-run-' + name,
          passed,
          required: true,
          message: passed
            ? GOOGLE_PROJECT + ': ' + name + ' health OK via ' + url + ' (' + source + '); exact revision and traffic require independent verification'
            : GOOGLE_PROJECT + ': ' + name + ' health failed (HTTP ' + response.status + ') via ' + url + ' (' + source + ')',
        };
      } catch {
        return {
          name: 'google-cloud-run-' + name,
          passed: false,
          required: true,
          message: GOOGLE_PROJECT + ': ' + name + ' health unreachable via ' + url + ' (' + source + ')',
        };
      }
    }));
    const githubConnected = process.env.PARIS_GITHUB_AUTH_MODE === 'app'
      ? Boolean(await getGitHubAppToken().catch(() => null))
      : Boolean(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_PERSONAL_ACCESS_TOKEN);
    return buildCapabilityHealth('deployments', [
      {
        name: 'github-integration',
        passed: githubConnected,
        required: true,
        message: 'GitHub dispatch token checked (does not prove Cloud Run deployment)',
      },
      ...results,
    ]);
  });
}
