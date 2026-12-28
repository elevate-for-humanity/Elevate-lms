import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
/**
 * Platform configuration loader.
 *
 * Reads from `platform_settings` (the admin-editable key/value table) with
 * env var fallbacks for build-time and cold-start scenarios.
 *
 * Usage (server components / API routes):
 *   import { getPlatformConfig } from '@/lib/config/platform-config';
 *   const cfg = await getPlatformConfig();
 *   cfg.orgName   // "Elevate for Humanity"
 *   cfg.siteUrl   // "https://www.elevateforhumanity.org"
 *
 * Usage (client components — static values baked at build time):
 *   import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
 *   PLATFORM_DEFAULTS.orgName
 */

import { cache } from 'react';
import { requireAdminClient } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';

// `canonicalDomain` is the registrable/root domain used to derive service hosts
// and email addresses. The public website origin remains `siteUrl` (www).
// Normalize old values such as "www.elevateforhumanity.org" so callers that
// prepend `admin.` never generate the invalid host admin.www.elevateforhumanity.org.
function normalizeCanonicalDomain(value: string): string {
  const raw = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .replace(/\.$/, '')
    .replace(/^www\./, '');

  return raw || 'elevateforhumanity.org';
}

// ── Build-time / env-var defaults ─────────────────────────────────────────────
// These are the fallback values used when platform_settings has no row for a key.
// Override via environment variables in ECS task definition or .env.local.

// Fail-safe canonical origin (Dec 24, 2026): NEXT_PUBLIC_SITE_URL is honored
// only when it points at the canonical elevateforhumanity.org domain. A value
// on any other host (e.g. the .com TLD, which Elevate does not operate as its
// site) is ignored with a warning instead of silently leaking into printed
// certificate links, emails, and QR codes.
export function canonicalSiteUrl(raw: string | undefined): string {
  const fallback = 'https://www.elevateforhumanity.org';
  if (!raw) return fallback;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    if (
      host === 'elevateforhumanity.org'
      || host.endsWith('.elevateforhumanity.org')
      || (
        (process.env.ELEVATE_PLAYWRIGHT_DEV === '1' || process.env.NEXT_PUBLIC_ISOLATED_QA_ORIGINS === '1')
        && (host === 'localhost' || host === '127.0.0.1')
      )
    ) {
      return new URL(raw).origin;
    }
    console.warn(
      `[platform-config] NEXT_PUBLIC_SITE_URL host "${host}" is not the canonical elevateforhumanity.org domain; ignoring it.`,
    );
    return fallback;
  } catch {
    return fallback;
  }
}

export const PLATFORM_DEFAULTS = {
  orgName: process.env.NEXT_PUBLIC_ORG_NAME ?? `Elevate for Humanity`,
  orgLegalName:
    process.env.NEXT_PUBLIC_ORG_LEGAL_NAME ??
    `Elevate for Humanity Career & Technical Institute`,
  siteUrl: canonicalSiteUrl(process.env.NEXT_PUBLIC_SITE_URL),
  supportEmail:
    process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? `support@elevateforhumanity.org`,
  mainPhone: PUBLIC_CONTACT_PHONE.display,
  supportPhone: PUBLIC_CONTACT_PHONE.display,
  emailFromName:
    process.env.NEXT_PUBLIC_EMAIL_FROM_NAME ?? `Elevate for Humanity`,
  emailFromAddress:
    process.env.NEXT_PUBLIC_EMAIL_FROM_ADDRESS ?? `noreply@elevateforhumanity.org`,
  certificateHolder:
    process.env.NEXT_PUBLIC_CERT_HOLDER ?? `Elevate for Humanity`,
  canonicalDomain: normalizeCanonicalDomain(
    process.env.NEXT_PUBLIC_CANONICAL_DOMAIN ?? `elevateforhumanity.org`,
  ),
} as const;

export type PlatformConfig = typeof PLATFORM_DEFAULTS;

// ── Server-side loader (cached per request) ───────────────────────────────────

/**
 * Returns platform config merged from platform_settings DB rows + env defaults.
 * DB values take priority over env vars.
 * Safe to call from any server component or API route — uses service-role client.
 */
export const getPlatformConfig = cache(async (): Promise<PlatformConfig> => {
  try {
    const db = await requireAdminClient();
    const { data: rows, error } = await db
      .from('platform_settings')
      .select('key, value')
      .in('key', [
        'site_name',
        'org_legal_name',
        'site_url',
        'support_email',
        'contact_phone',
        'email_from_name',
        'email_from_address',
        'certificate_holder',
        'canonical_domain',
      ]);

    if (error) {
      logger.warn('[getPlatformConfig] platform_settings query failed — using env defaults', error);
      return PLATFORM_DEFAULTS;
    }

    const s: Record<string, string> = Object.fromEntries(
      (rows ?? []).map((r: { key: string; value: string }) => [r.key, r.value]),
    );

    return {
      orgName: s['site_name'] || PLATFORM_DEFAULTS.orgName,
      orgLegalName: s['org_legal_name'] || PLATFORM_DEFAULTS.orgLegalName,
      siteUrl: s['site_url'] || PLATFORM_DEFAULTS.siteUrl,
      supportEmail: s['support_email'] || PLATFORM_DEFAULTS.supportEmail,
      // Temporary owner-directed public contact while PBX repairs are pending.
      mainPhone: PLATFORM_DEFAULTS.mainPhone,
      supportPhone: PLATFORM_DEFAULTS.supportPhone,
      emailFromName: s['email_from_name'] || PLATFORM_DEFAULTS.emailFromName,
      emailFromAddress: s['email_from_address'] || PLATFORM_DEFAULTS.emailFromAddress,
      certificateHolder: s['certificate_holder'] || PLATFORM_DEFAULTS.certificateHolder,
      canonicalDomain: normalizeCanonicalDomain(
        s['canonical_domain'] || PLATFORM_DEFAULTS.canonicalDomain,
      ),
    };
  } catch (err) {
    logger.warn('[getPlatformConfig] unexpected error — using env defaults', err);
    return PLATFORM_DEFAULTS;
  }
});
