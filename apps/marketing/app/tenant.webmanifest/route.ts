import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { getTenantSlugFromHeaders } from '@/lib/tenant/get-tenant-slug';
import { loadPublishedSiteBySubdomain } from '@/lib/tenant/load-published-site';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { getAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * Tenant-scoped web app manifest (defect D-9).
 *
 * Tenant sites are served by this app under their own hosts, but the root
 * layout's manifest is the Elevate marketing manifest — so installing
 * joininvicta.com (or any tenant site) installed "Elevate" instead of the
 * tenant's own app. Tenant pages now point at this route, which builds the
 * manifest from the tenant's own published site: its name, its brand
 * colors, and its own icons. joininvicta.com installs as Invicta, with the
 * Invicta icon set; every other tenant installs under its own name.
 */
async function resolveTenantSlug(): Promise<string | null> {
  const fromMiddleware = await getTenantSlugFromHeaders();
  if (fromMiddleware) return fromMiddleware;

  // Manifest requests may not pass through the page middleware that stamps
  // x-tenant-slug / x-tenant-host, so fall back to resolving the Host
  // header through website_domains exactly as the page path does.
  const h = await headers();
  const host = h.get('host')?.split(':')[0]?.trim().toLowerCase();
  if (!host) return null;
  const db = await getAdminClient();
  if (!db) return null;
  const { data: domain } = await db
    .from('website_domains')
    .select('website_id, status')
    .ilike('hostname', host)
    .eq('status', 'active')
    .maybeSingle();
  if (domain?.website_id) {
    const snapshot = await loadPublishedWebsiteSnapshot(db, { websiteId: domain.website_id });
    if (snapshot?.subdomain) return snapshot.subdomain;
  }

  // Tenant subdomains (<slug>.elevateforhumanity.org) are not rows in
  // website_domains — that table holds custom domains only — so manifest
  // requests on a tenant's own subdomain fell through to the bare "Site"
  // manifest even though the tenant's pages resolve fine. Parse the slug
  // from the host itself; platform hosts are not tenants. The caller's
  // published-site load still verifies the slug is a real published site.
  const PLATFORM_HOSTS = new Set(['www', 'app', 'admin', 'lms', 'store', 'phone', 'studio', 'api']);
  const sub = host.match(/^([a-z0-9-]+)\.elevateforhumanity\.org$/);
  if (sub && !PLATFORM_HOSTS.has(sub[1])) return sub[1];
  return null;
}

export async function GET() {
  const slug = await resolveTenantSlug();
  const site = slug ? await loadPublishedSiteBySubdomain(slug) : null;

  if (!site) {
    // Never fall back to the platform manifest on a tenant host: a bare,
    // unnamed manifest is the honest failure mode.
    return NextResponse.json(
      {
        name: 'Site',
        short_name: 'Site',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#111827',
        icons: [],
      },
      { headers: { 'Content-Type': 'application/manifest+json' } },
    );
  }

  const branding = site.config.branding;
  const isInvicta = site.subdomain === 'joininvicta';
  const icons = isInvicta
    ? [
        { src: '/icons/invicta/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/invicta/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/invicta/icon-192-maskable.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
        { src: '/icons/invicta/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ]
    : branding.logoImage
      ? [{ src: branding.logoImage, sizes: 'any', type: 'image/png', purpose: 'any' }]
      : [
          // No logo of its own: the platform emblem set, the builder's
          // existing fallback pattern (the same set the platform
          // manifest declares). A named tenant manifest must not ship
          // an empty icon list.
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ];

  return NextResponse.json(
    {
      name: site.siteName,
      short_name: (branding.logoText || site.siteName).slice(0, 30),
      description: site.config.seo?.description || branding.tagline || undefined,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: branding.backgroundColor || '#ffffff',
      theme_color: branding.primaryColor || '#111827',
      icons,
    },
    { headers: { 'Content-Type': 'application/manifest+json' } },
  );
}
