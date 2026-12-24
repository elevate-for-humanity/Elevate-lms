/**
 * Dev Studio deployment health targets — config-driven, never literal
 * Cloud Run service URLs.
 *
 * Until Dec 24, 2026 the deployments health route fetched literal
 * `elevate-*-migration-<hash>-uc.a.run.app` URLs. Those URLs embed a
 * per-service hash: recreate a service and the check aims at a ghost
 * forever while reporting "required" failures (or, worse, health for a
 * stale twin). The stable contract is the canonical public domain —
 * Cloud Run domain mappings are re-pointed by the deploy pipeline when a
 * service is recreated, the domain never changes.
 *
 * Resolution order per service:
 *   1. DEVSTUDIO_HEALTH_URL_<NAME> env override (platform config), if set.
 *   2. The canonical public domain for that surface.
 */

export interface ServiceHealthTarget {
  name: 'marketing' | 'admin' | 'lms';
  /** Base URL the health probe fetches (`<url>/api/health`). */
  url: string;
  /** Where the target came from, surfaced in health messages. */
  source: 'env-override' | 'canonical-domain';
}

const CANONICAL_HEALTH_URLS: Record<ServiceHealthTarget['name'], string> = {
  marketing: 'https://www.elevateforhumanity.org',
  admin: 'https://admin.elevateforhumanity.org',
  lms: 'https://app.elevateforhumanity.org',
};

const ENV_OVERRIDES: Record<ServiceHealthTarget['name'], string> = {
  marketing: 'DEVSTUDIO_HEALTH_URL_MARKETING',
  admin: 'DEVSTUDIO_HEALTH_URL_ADMIN',
  lms: 'DEVSTUDIO_HEALTH_URL_LMS',
};

export function resolveServiceHealthTargets(
  env: NodeJS.ProcessEnv = process.env,
): ServiceHealthTarget[] {
  return (Object.keys(CANONICAL_HEALTH_URLS) as ServiceHealthTarget['name'][]).map((name) => {
    const override = env[ENV_OVERRIDES[name]]?.trim();
    if (override) {
      return { name, url: override.replace(/\/+$/, ''), source: 'env-override' as const };
    }
    return { name, url: CANONICAL_HEALTH_URLS[name], source: 'canonical-domain' as const };
  });
}
