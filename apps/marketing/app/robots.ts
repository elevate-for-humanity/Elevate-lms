import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { PRIVATE_ROUTE_PREFIXES, PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import { isSupersonicHost, SUPERSONIC_ORIGIN } from '@/lib/tax-software/supersonic-discovery';
import { hostPageAliasPath, tenantSlugFromAppHost } from '@/lib/tenant/middleware-tenant-routing';

// Hosts the platform itself answers for — mirrors ELEVATE_PUBLIC_HOSTS in
// middleware.ts. Anything else reaching this app is a tenant custom domain.
const PLATFORM_HOSTS = new Set([
  'elevateforhumanity.org',
  'www.elevateforhumanity.org',
  'app.elevateforhumanity.org',
  'admin.elevateforhumanity.org',
  'portal.elevateforhumanity.org',
  'store.elevateforhumanity.org',
  'testing.elevateforhumanity.org',
  'supersonicfastcash.org',
  'www.supersonicfastcash.org',
]);

function isCustomTenantHost(host: string): boolean {
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  if (PLATFORM_HOSTS.has(host)) return false;
  if (host.endsWith('.elevateforhumanity.org')) return false;
  if (host.endsWith('.run.app') || host.endsWith('.northflank.app')) return false;
  return true;
}

const DEFAULT_RULES: MetadataRoute.Robots['rules'] = [
  {
    userAgent: '*',
    allow: '/',
    disallow: [...PRIVATE_ROUTE_PREFIXES],
  },
  {
    userAgent: 'OAI-SearchBot',
    allow: '/',
    disallow: [...PRIVATE_ROUTE_PREFIXES],
  },
];

export default async function robots(): Promise<MetadataRoute.Robots> {
  const host = ((await headers()).get('host') ?? '').split(',')[0].trim().split(':')[0].toLowerCase();

  // Supersonic Fast Cash's own domain serves its own robots policy,
  // pointing crawlers at its own sitemap (prepared asset, Dec 23, 2026).
  if (isSupersonicHost(host)) {
    return {
      rules: [
        {
          userAgent: '*',
          allow: '/',
          disallow: [...PRIVATE_ROUTE_PREFIXES],
        },
        { userAgent: 'GPTBot', allow: '/' },
        { userAgent: 'ChatGPT-User', allow: '/' },
        { userAgent: 'ClaudeBot', allow: '/' },
        { userAgent: 'PerplexityBot', allow: '/' },
        { userAgent: 'Google-Extended', allow: '/' },
        { userAgent: 'Bingbot', allow: '/' },
      ],
      sitemap: [`${SUPERSONIC_ORIGIN}/sitemap.xml`],
      host: SUPERSONIC_ORIGIN,
    };
  }

  // Host-aware sitemap separation (Dec 27, 2026): a tenant subdomain or a
  // tenant custom domain serves its OWN sitemap (see app/sitemap.ts), so
  // its robots policy points crawlers at that file — not at the canonical
  // sitemap, which lists only canonical-origin URLs. First-party alias
  // subdomains serve a main-site page and keep the canonical policy.
  const tenantSlug = tenantSlugFromAppHost(host);
  if ((tenantSlug && !hostPageAliasPath(tenantSlug)) || isCustomTenantHost(host)) {
    const origin = `https://${host}`;
    return {
      rules: DEFAULT_RULES,
      sitemap: [`${origin}/sitemap.xml`],
      host: origin,
    };
  }

  // The store host serves the storefront sitemap on its own origin.
  if (host === 'store.elevateforhumanity.org') {
    return {
      rules: DEFAULT_RULES,
      sitemap: [`https://store.elevateforhumanity.org/sitemap.xml`],
      host: 'https://store.elevateforhumanity.org',
    };
  }

  return {
    rules: DEFAULT_RULES,
    sitemap: [`${PUBLIC_SITE_ORIGIN}/sitemap.xml`, `${PUBLIC_SITE_ORIGIN}/image-sitemap.xml`],
    host: PUBLIC_SITE_ORIGIN,
  };
}
