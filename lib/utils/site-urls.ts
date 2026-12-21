import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
/**
 * Site URL Configuration
 *
 * Single source of truth for deployed Elevate service origins and common links.
 * Do not hardcode production domains in components or route handlers.
 */

import { resolveLmsHost } from '../routing/lms-host';
import { configuredServiceOrigin } from '../routing/internal-origin';

/** Registrable/root domain used when code derives service hosts such as admin.*. */
function canonicalDomain(value: string): string {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
  const [hostname = ''] = normalized.split('/');
  const domain = hostname
    .replace(/\.$/, '')
    .replace(/^www\./, '');
  return domain || 'elevateforhumanity.org';
}

// Env-provided origins are sanitized: an internal bind origin
// (0.0.0.0/localhost) set by mistake falls back to the canonical origin
// instead of leaking into every redirect derived from these values.
const SITE_URL = configuredServiceOrigin(
  process.env.NEXT_PUBLIC_SITE_URL,
  'https://www.elevateforhumanity.org',
);
const APP_URL = resolveLmsHost(
  process.env.NEXT_PUBLIC_LMS_URL,
  process.env.NEXT_PUBLIC_APP_URL,
);
const ADMIN_URL = configuredServiceOrigin(
  process.env.NEXT_PUBLIC_ADMIN_URL,
  'https://admin.elevateforhumanity.org',
);
const CANONICAL_DOMAIN = canonicalDomain(
  process.env.NEXT_PUBLIC_CANONICAL_DOMAIN || 'elevateforhumanity.org',
);
const SUPPORT_EMAIL = process.env.NEXT_PUBLIC_SUPPORT_EMAIL || 'elevate4humanityedu@gmail.com';
const INFO_EMAIL = process.env.NEXT_PUBLIC_INFO_EMAIL || 'elevate4humanityedu@gmail.com';
const FROM_EMAIL = process.env.NEXT_PUBLIC_EMAIL_FROM_ADDRESS || 'noreply@elevateforhumanity.org';
const SUPPORT_PHONE = PUBLIC_CONTACT_PHONE.display;

export const siteUrls = {
  site: SITE_URL,
  www: SITE_URL,
  app: APP_URL,
  lms: APP_URL,
  admin: ADMIN_URL,

  apply: `${SITE_URL}/apply`,
  enroll: `${SITE_URL}/enroll`,
  contact: `${SITE_URL}/contact`,
  login: `${APP_URL}/login`,
  parisWorkspace: `${APP_URL}/account/ai-team?view=workspace`,
  dashboard: `${APP_URL}/lms/dashboard`,
  employerPortal: `${APP_URL}/employer/dashboard`,
  adminLogin: `${ADMIN_URL}/login`,
  adminDashboard: `${ADMIN_URL}/dashboard`,

  emails: {
    support: SUPPORT_EMAIL,
    info: INFO_EMAIL,
    from: FROM_EMAIL,
    fromName: process.env.NEXT_PUBLIC_EMAIL_FROM_NAME || 'Elevate for Humanity',
  },

  org: {
    name: process.env.NEXT_PUBLIC_ORG_NAME || 'Elevate for Humanity',
    legalName:
      process.env.NEXT_PUBLIC_ORG_LEGAL_NAME ||
      'Elevate for Humanity Technical and Career Institute',
    phone: SUPPORT_PHONE,
    address: process.env.NEXT_PUBLIC_ORG_LOCATION || 'Indianapolis, Indiana',
    cage: process.env.NEXT_PUBLIC_CAGE_CODE || '0Q856',
  },

  canonicalDomain: CANONICAL_DOMAIN,
} as const;

export default siteUrls;
