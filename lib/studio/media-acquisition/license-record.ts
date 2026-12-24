/**
 * License evidence for server-side (API) media acquisition.
 *
 * The Envato workspace flow proves a license by OBSERVATION: the item's own
 * detail page was seen in an authenticated workspace, with the item ID, the
 * observation time and the verification status recorded on the entitlement
 * (see observedLicenseEvidence in the platform-media adapter). A bare terms
 * URL never counts.
 *
 * API providers are held to the same standard. The evidence is a structured
 * record captured from the PROVIDER'S OWN API response at acquisition time:
 * the item's identity, its canonical provider page, the license that governs
 * every item the provider serves, the creator attribution the license asks
 * to preserve, and the capture timestamp. Validation re-checks the record
 * against the entitlement row (provider + item ID must agree), the
 * provider's canonical domain, and the clock — a record that disagrees with
 * the row it sits on, or that was "captured" in the future, is not evidence.
 */

export type ServerLicenseRecord = {
  channel: 'server-api';
  provider: string;
  itemId: string;
  licenseType: string;
  licenseTermsUrl: string;
  itemUrl: string;
  apiItemUrl?: string;
  creatorName?: string;
  creatorUrl?: string;
  attribution?: string;
  capturedAt: string;
};

type ServerProviderSpec = {
  /** Host suffixes the item page URL may live on. */
  hosts: string[];
  licenseType: string;
  licenseTermsUrl: string;
};

/** Providers whose APIs genuinely support programmatic acquisition under a
 * license that covers course content. Envato is deliberately absent: the
 * Elements subscription has no API download path (the Market API token in
 * the vault is a different product and the acquisition command forbids it),
 * so Envato is served by the held-session channel instead. */
export const SERVER_LICENSED_PROVIDERS: Record<string, ServerProviderSpec> = {
  pexels: {
    hosts: ['pexels.com'],
    licenseType: 'Pexels License',
    licenseTermsUrl: 'https://www.pexels.com/license/',
  },
};

export function isServerLicensedProvider(provider: unknown): provider is string {
  return typeof provider === 'string' && provider in SERVER_LICENSED_PROVIDERS;
}

function httpsUrlOnHosts(value: unknown, hosts: string[]): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  return hosts.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
    ? value.trim()
    : null;
}

/** Build the license record for a Pexels API item from the provider's own
 * response fields. The Pexels License governs every photo and video the API
 * serves (pexels.com/license); attribution is not required by the license
 * but the creator credit is preserved here because the license asks that it
 * be appreciated, and the record is stronger with it. */
export function buildPexelsLicenseRecord(input: {
  itemId: string | number;
  itemUrl: string;
  apiItemUrl?: string;
  creatorName?: string;
  creatorUrl?: string;
  capturedAt?: Date;
}): ServerLicenseRecord {
  const spec = SERVER_LICENSED_PROVIDERS.pexels;
  const creatorName = input.creatorName?.trim() || undefined;
  return {
    channel: 'server-api',
    provider: 'pexels',
    itemId: String(input.itemId),
    licenseType: spec.licenseType,
    licenseTermsUrl: spec.licenseTermsUrl,
    itemUrl: input.itemUrl,
    apiItemUrl: input.apiItemUrl,
    creatorName,
    creatorUrl: input.creatorUrl?.trim() || undefined,
    attribution: creatorName ? `Video by ${creatorName} on Pexels` : undefined,
    capturedAt: (input.capturedAt ?? new Date()).toISOString(),
  };
}

export function validateServerLicenseRecord(
  record: unknown,
  provider: unknown,
): ServerLicenseRecord | null {
  if (!isServerLicensedProvider(provider)) return null;
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  const value = record as Record<string, unknown>;
  const spec = SERVER_LICENSED_PROVIDERS[provider];
  if (value.channel !== 'server-api' || value.provider !== provider) return null;
  if (typeof value.itemId !== 'string' || !value.itemId.trim()) return null;
  if (value.licenseType !== spec.licenseType) return null;
  if (value.licenseTermsUrl !== spec.licenseTermsUrl) return null;
  const itemUrl = httpsUrlOnHosts(value.itemUrl, spec.hosts);
  if (!itemUrl) return null;
  const capturedAt = typeof value.capturedAt === 'string' ? Date.parse(value.capturedAt) : NaN;
  // A capture may be clock-skewed by seconds, never by minutes into the future.
  if (!Number.isFinite(capturedAt) || capturedAt > Date.now() + 5 * 60 * 1000) return null;
  return {
    channel: 'server-api',
    provider,
    itemId: value.itemId.trim(),
    licenseType: spec.licenseType,
    licenseTermsUrl: spec.licenseTermsUrl,
    itemUrl,
    apiItemUrl: typeof value.apiItemUrl === 'string' ? value.apiItemUrl : undefined,
    creatorName: typeof value.creatorName === 'string' ? value.creatorName : undefined,
    creatorUrl: typeof value.creatorUrl === 'string' ? value.creatorUrl : undefined,
    attribution: typeof value.attribution === 'string' ? value.attribution : undefined,
    capturedAt: new Date(capturedAt).toISOString(),
  };
}

/**
 * The evidence pointer for a server-acquired entitlement, held to the same
 * rigor as observedLicenseEvidence: item-level, provider-consistent and
 * time-checked. Returns the item's canonical provider page — the record it
 * resolves to lives in the entitlement metadata — or undefined when the
 * entitlement carries no valid provider record.
 */
export function serverLicenseEvidence(entitlement: {
  provider?: unknown;
  provider_item_id?: unknown;
  metadata?: unknown;
}): string | undefined {
  const metadata =
    entitlement.metadata && typeof entitlement.metadata === 'object'
      ? (entitlement.metadata as Record<string, unknown>)
      : {};
  const record = validateServerLicenseRecord(metadata.licenseRecord, entitlement.provider);
  if (!record) return undefined;
  if (record.itemId !== String(entitlement.provider_item_id ?? '').trim()) return undefined;
  return record.itemUrl;
}
