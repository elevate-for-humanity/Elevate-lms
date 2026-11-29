import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([, entry]) => entry !== undefined).sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => [key, ordered(entry)]));
  return value;
}
function content(config: Record<string, unknown>) {
  const { meta: _metadata, ...value } = config;
  return JSON.stringify(ordered(value));
}

/** An incomplete interview is not evidence that the customer has not authored a draft. */
export function isUntouchedProvisionedWebsite(site: { site_config?: unknown; site_name?: string | null; is_published?: boolean | null }) {
  if (site.is_published === true) return false;
  const config = object(site.site_config), meta = object(config.meta);
  // The marker is conservative even when a legacy client supplied a malformed value.
  if (Object.hasOwn(meta, 'customerAuthoredAt') || meta.parisInterviewCompleted !== false ||
      meta.source !== 'default-site-config' || typeof meta.organizationName !== 'string') return false;
  if (typeof site.site_name === 'string' && site.site_name !== meta.organizationName) return false;
  const footer = object(config.footer);
  const baseline = buildDefaultSiteConfig({
    organizationName: meta.organizationName,
    organizationType: typeof meta.organizationType === 'string' ? meta.organizationType : undefined,
    industry: typeof meta.industry === 'string' ? meta.industry : undefined,
    contactEmail: typeof footer.contactEmail === 'string' ? footer.contactEmail : undefined,
  });
  // Legacy rows have no authorship marker. Only an exact unchanged default is
  // safely reusable; one edited picture, page, price or word makes it occupied.
  return content(config) === content(baseline as unknown as Record<string, unknown>);
}

/** Set only after an authenticated explicit authoring action, never during provisioning. */
export function markWebsiteDraftAuthored(config: TenantSiteConfig, previous?: TenantSiteConfig): TenantSiteConfig {
  const meta: Record<string, unknown> = { ...config.meta, customerAuthoredAt: new Date().toISOString() };
  // A manual save cannot complete or revoke the PARIS interview on the customer's behalf.
  if (previous) meta.parisInterviewCompleted = previous.meta?.parisInterviewCompleted;
  return { ...config, meta };
}
