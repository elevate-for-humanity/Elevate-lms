import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { PUBLIC_ROUTE_REGISTRY, PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import { isSupersonicHost, SUPERSONIC_SITEMAP } from '@/lib/tax-software/supersonic-discovery';
import { hostPageAliasPath, tenantSlugFromAppHost } from '@/lib/tenant/middleware-tenant-routing';
import { loadPublishedSiteBySubdomain as loadServableSiteBySubdomain } from '@/lib/tenant/load-published-site';
import { getApprovedShops } from '@/lib/programs/host-shops';
import { STATIC_PROGRAM_MAP } from '@/data/programs';
import { loadPublishedProgramSlugs, NON_INDEXABLE_PROGRAM_PATHS } from '@/lib/programs/published-program-slugs';
import { STATIC_POSTS } from '@/content/blog/posts';
import { getDb } from '@/lib/lms/api';
import { HOST_SHOP_REGIONS } from '@/lib/marketing/host-shop-regions';
import { HVAC_EMPLOYER_REGIONS } from '@/lib/marketing/hvac-employer-regions';
import {
  EMPLOYER_NETWORK_REGIONS,
  EMPLOYER_TALENT_PATHWAYS,
} from '@/lib/marketing/employer-talent-network';

// The DB-driven sections (published tenant sites and their pages, DB blog
// routes) only populate when the sitemap is generated at request time with
// database credentials available. Without revalidation the route is
// prerendered at build time — where those reads silently fail — and every
// tenant site vanishes from the sitemap in production (proven live
// Dec 26, 2026: only the hand-registered meri-gold-round tenant survived).
// Hourly ISR keeps the tenant sections real without a per-request rebuild.
// Rendered per request, deliberately: the tenant/blog/host-shop sections
// below are database-driven, and any cached generation happens in a context
// where database reads fail (build-time prerender has no credentials), which
// silently froze those sections out of the served sitemap (proven live
// Dec 27, 2026: every DB-driven section empty while the data was published).
// A sitemap is crawler-polled, not user-latency traffic; correctness of the
// contents outranks caching here.
export const dynamic = 'force-dynamic';

// Host-aware sitemap separation (Dec 27, 2026). A sitemap file may only
// list URLs on the host that serves it — the production verifier asserts
// exactly that for the canonical sitemap, and it is correct: one file
// mixing www, tenant subdomains and tenant custom domains is rejected as
// noncanonical and blocks release acceptance. So each host serves its OWN
// sitemap:
//   - the canonical Elevate hosts serve the platform sitemap below, which
//     contains only PUBLIC_SITE_ORIGIN URLs — tenant discovery is preserved
//     inside it through every tenant's /sites/<subdomain> paths, which ARE
//     canonical-origin URLs;
//   - a tenant subdomain (<slug>.elevateforhumanity.org) or a tenant custom
//     domain serves that one site's sitemap, on its own origin;
//   - the store host serves the storefront routes on the store origin;
//   - Supersonic's domain serves its own sitemap (above).
// Middleware bypasses tenant rewriting for /sitemap paths, so the request
// host reaches this function unmodified and host branching here is the
// platform's established pattern (the Supersonic branch below predates it).

const STORE_ORIGIN = 'https://store.elevateforhumanity.org';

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

function normalizeHost(host: string | null | undefined): string {
  return (host ?? '').split(',')[0].trim().split(':')[0].toLowerCase();
}

function isCustomTenantHost(host: string): boolean {
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  if (PLATFORM_HOSTS.has(host)) return false;
  if (host.endsWith('.elevateforhumanity.org')) return false;
  if (host.endsWith('.run.app') || host.endsWith('.northflank.app')) return false;
  return true;
}

type PublishedSiteRow = { id: string; subdomain: string | null; updated_at: string | null };

async function loadPublishedSiteBySubdomain(
  subdomain: string,
): Promise<PublishedSiteRow | null> {
  const db = await getDb();
  const { data } = await db
    .from('user_websites')
    .select('id, subdomain, updated_at')
    .eq('subdomain', subdomain)
    .eq('is_published', true)
    .limit(1);
  return (data?.[0] as PublishedSiteRow) ?? null;
}

async function loadPublishedSiteByDomain(host: string): Promise<PublishedSiteRow | null> {
  const db = await getDb();
  const { data: domains } = await db
    .from('website_domains')
    .select('website_id')
    .eq('hostname', host)
    .eq('status', 'active')
    .limit(1);
  const websiteId = (domains?.[0] as any)?.website_id;
  if (!websiteId) return null;
  const { data } = await db
    .from('user_websites')
    .select('id, subdomain, updated_at')
    .eq('id', websiteId)
    .eq('is_published', true)
    .limit(1);
  return (data?.[0] as PublishedSiteRow) ?? null;
}

/**
 * One tenant site's own sitemap, on the host it was requested from: its
 * homepage plus every published page from its latest publication snapshot.
 * Drafts and noindex pages are never listed.
 */
async function tenantSiteSitemap(
  origin: string,
  site: PublishedSiteRow,
): Promise<MetadataRoute.Sitemap> {
  const routes: MetadataRoute.Sitemap = [
    {
      url: origin,
      lastModified: new Date(site.updated_at || Date.now()),
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    },
  ];
  try {
    const db = await getDb();
    const { data: publications } = await db
      .from('website_publications')
      .select('site_config, published_at')
      .eq('website_id', site.id)
      .order('published_at', { ascending: false })
      .limit(1);
    const config = (publications?.[0] as any)?.site_config;
    const pages = Array.isArray(config?.pages) ? config.pages : [];
    const seen = new Set<string>([origin]);
    for (const page of pages) {
      const raw = typeof page?.slug === 'string' ? page.slug.trim() : '';
      if (!raw || raw === '/') continue;
      if (page?.seo?.noindex === true) continue;
      const slug = raw.startsWith('/') ? raw : `/${raw}`;
      const url = `${origin}${slug}`;
      if (seen.has(url)) continue;
      seen.add(url);
      routes.push({
        url,
        lastModified: new Date(site.updated_at || Date.now()),
        changeFrequency: 'weekly' as const,
        priority: 0.6,
      });
    }
  } catch (err) {
    console.error('[sitemap] tenant publication read failed:', err);
  }
  return routes;
}

/**
 * Canonical public sitemap authority.
 *
 * The hand-maintained route registry covers stable marketing/legal routes. Public
 * program records and blog posts are additive so Google discovery cannot silently
 * omit valid dynamic content. Private dashboards, authentication routes and APIs
 * are intentionally excluded. Every URL emitted on the canonical hosts is on
 * PUBLIC_SITE_ORIGIN — tenant sites appear through their /sites/<subdomain>
 * paths here and through their own hosts' sitemaps (see the header note).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const requestHost = normalizeHost((await headers()).get('host'));

  // Supersonic Fast Cash's own domain serves its own sitemap — the eight
  // confirmed tax URLs on supersonicfastcash.org — not the platform's.
  if (isSupersonicHost(requestHost)) return SUPERSONIC_SITEMAP;

  // Tenant subdomain (<slug>.elevateforhumanity.org): that site's own
  // sitemap on its own origin. Reserved/platform subdomains resolve to
  // null in tenantSlugFromAppHost and fall through to the canonical map.
  const tenantSlug = tenantSlugFromAppHost(requestHost);
  // First-party alias subdomains (e.g. prestige-barber) serve a main-site
  // page, not a tenant site — they keep the canonical sitemap.
  if (tenantSlug && !hostPageAliasPath(tenantSlug)) {
    try {
      const site = await loadPublishedSiteBySubdomain(tenantSlug);
      // List only what the tenant renderer itself would serve: a site
      // with no published snapshot or no active Website Builder
      // entitlement renders as a noindexed "Site not found" page, and
      // advertising it here is what fed Search Console's "Excluded by
      // 'noindex' tag" report (Dec 24, 2026).
      if (site && (await loadServableSiteBySubdomain(tenantSlug))) {
        return tenantSiteSitemap(`https://${requestHost}`, site);
      }
    } catch (err) {
      console.error('[sitemap] tenant subdomain resolution failed:', err);
    }
    return [];
  }

  // Storefront pages are served and indexed on store.elevateforhumanity.org;
  // www only redirects them, so on the store host they form its own sitemap.
  const isStoreHostPath = (path: string) => path === '/store' || path.startsWith('/store/');
  if (requestHost === 'store.elevateforhumanity.org') {
    return PUBLIC_ROUTE_REGISTRY
      .filter((route) => isStoreHostPath(route.path) && !NON_INDEXABLE_PROGRAM_PATHS.has(route.path))
      .map((route) => ({
        url: `${STORE_ORIGIN}${route.path}`,
        lastModified: new Date(route.lastModified),
        changeFrequency: route.changeFrequency,
        priority: route.priority,
      }));
  }

  // Tenant custom domain: that site's own sitemap on its own origin. A
  // host that resolves to no published site gets an empty sitemap — never
  // the canonical file, whose URLs are foreign on this host.
  if (isCustomTenantHost(requestHost)) {
    try {
      const site = await loadPublishedSiteByDomain(requestHost);
      if (site?.subdomain && (await loadServableSiteBySubdomain(site.subdomain))) {
        return tenantSiteSitemap(`https://${requestHost}`, site);
      }
    } catch (err) {
      console.error('[sitemap] tenant domain resolution failed:', err);
    }
    return [];
  }

  const publishedProgramSlugs = await loadPublishedProgramSlugs();
  const staticRoutes: MetadataRoute.Sitemap = PUBLIC_ROUTE_REGISTRY
    .filter((route) => !NON_INDEXABLE_PROGRAM_PATHS.has(route.path) && !isStoreHostPath(route.path))
    .filter((route) => {
      const slug = /^\/programs\/([^/]+)$/.exec(route.path)?.[1];
      return !slug || !STATIC_PROGRAM_MAP.has(slug) || publishedProgramSlugs.has(slug);
    })
    .map((route) => ({
    url: `${PUBLIC_SITE_ORIGIN}${route.path === '/' ? '' : route.path}`,
    lastModified: new Date(route.lastModified),
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));

  const trustAndBuyerRoutes: MetadataRoute.Sitemap = [
    {
      url: `${PUBLIC_SITE_ORIGIN}/trust`,
      changeFrequency: 'monthly',
      priority: 0.9,
    },
    {
      url: `${PUBLIC_SITE_ORIGIN}/procurement`,
      changeFrequency: 'monthly',
      priority: 0.9,
    },
    {
      url: `${PUBLIC_SITE_ORIGIN}/platform/demo`,
      changeFrequency: 'weekly',
      priority: 0.9,
    },
  ];

  // Every published program gets a sitemap entry. Publication is decided by
  // the Supabase programs rows (the same source the /programs index and the
  // /programs/[program] page read), NOT by the static data registry: the
  // static map only enriches pages for slugs that have an authored data file,
  // so gating discovery on it silently omitted every published program
  // without one (38 of 77 published programs missing, Jan 2, 2027 audit).
  const programRoutes: MetadataRoute.Sitemap = [...publishedProgramSlugs]
    .map((slug) => `/programs/${slug}`)
    .filter((path) => !NON_INDEXABLE_PROGRAM_PATHS.has(path))
    .map((path) => ({
      url: `${PUBLIC_SITE_ORIGIN}${path}`,
      changeFrequency: 'weekly',
      priority: 0.82,
    }));

  const hostShopRegionRoutes: MetadataRoute.Sitemap = HOST_SHOP_REGIONS.map((region) => ({
    url: `${PUBLIC_SITE_ORIGIN}/partners/host-shops/indiana/${region.slug}`,
    changeFrequency: 'monthly' as const,
    priority: 0.8,
  }));

  const hvacEmployerRoutes: MetadataRoute.Sitemap = [
    {
      url: `${PUBLIC_SITE_ORIGIN}/employers/hvac-partners`,
      changeFrequency: 'weekly' as const,
      priority: 0.86,
    },
    ...HVAC_EMPLOYER_REGIONS.map((region) => ({
      url: `${PUBLIC_SITE_ORIGIN}/employers/hvac-partners/indiana/${region.slug}`,
      changeFrequency: 'monthly' as const,
      priority: 0.78,
    })),
  ];

  const employerTalentRoutes: MetadataRoute.Sitemap = [
    {
      url: `${PUBLIC_SITE_ORIGIN}/employers/talent-network`,
      changeFrequency: 'weekly' as const,
      priority: 0.88,
    },
    ...EMPLOYER_TALENT_PATHWAYS.flatMap((pathway) => [
      {
        url: `${PUBLIC_SITE_ORIGIN}/employers/talent-network/${pathway.slug}`,
        changeFrequency: 'weekly' as const,
        priority: 0.84,
      },
      ...EMPLOYER_NETWORK_REGIONS.map((region) => ({
        url: `${PUBLIC_SITE_ORIGIN}/employers/talent-network/${pathway.slug}/indiana/${region.slug}`,
        changeFrequency: 'monthly' as const,
        priority: 0.76,
      })),
    ]),
  ];

  const staticBlogRoutes: MetadataRoute.Sitemap = STATIC_POSTS.filter((post) => post.published).map(
    (post) => ({
      url: `${PUBLIC_SITE_ORIGIN}/blog/${post.slug}`,
      lastModified: new Date(post.published_at),
      changeFrequency: 'monthly',
      priority: 0.68,
    }),
  );

  let databaseBlogRoutes: MetadataRoute.Sitemap = [];
  try {
    const db = await getDb();
    const { data: posts } = await db
      .from('blog_posts')
      .select('slug,published_at,updated_at')
      .eq('published', true)
      .not('slug', 'is', null);

    databaseBlogRoutes = (posts ?? [])
      .filter((post: any) => typeof post.slug === 'string' && post.slug.trim().length > 0)
      .map((post: any) => ({
        url: `${PUBLIC_SITE_ORIGIN}/blog/${post.slug}`,
        lastModified: new Date(post.updated_at || post.published_at || Date.now()),
        changeFrequency: 'monthly' as const,
        priority: 0.68,
      }));
  } catch (err) {
    // The static sitemap must still emit, but a failed database section is
    // surfaced in the logs — never silently swallowed (Dec 27, 2026 audit).
    console.error('[sitemap] database blog routes failed:', err);
  }

  let hostShopRoutes: MetadataRoute.Sitemap = [];
  try {
    const shops = await getApprovedShops();
    hostShopRoutes = shops
      .filter((shop) => Boolean(shop.publicSlug))
      .map((shop) => ({
        url: `${PUBLIC_SITE_ORIGIN}/host-shops/${shop.publicSlug}`,
        changeFrequency: 'weekly' as const,
        priority: 0.82,
      }));
  } catch (err) {
    console.error('[sitemap] host-shop discovery failed:', err);
  }

  // Tenant/business presences are first-class sitemap citizens (owner ruling,
  // Dec 24, 2026: every business presence gets the same setup as Elevate
  // itself). Inside the canonical sitemap they are discovered through their
  // /sites/<subdomain> paths on this origin — homepage and every published
  // page — never hand-listed. Their own hosts serve their own sitemaps
  // (tenantSiteSitemap above), which is where their custom-domain and
  // subdomain URLs live now; emitting those foreign origins here is what
  // the production verifier rejects.
  const tenantSiteRoutes: MetadataRoute.Sitemap = [];
  try {
    const db = await getDb();
    const { data: sites } = await db
      .from('user_websites')
      .select('id, subdomain, updated_at')
      .eq('is_published', true)
      .not('subdomain', 'is', null);
    const published = (sites ?? []).filter(
      (site: any) => typeof site.subdomain === 'string' && site.subdomain.trim().length > 0,
    );
    // A sitemap entry is a promise that the URL serves. The tenant
    // renderer refuses a site with no published snapshot or no active
    // Website Builder entitlement (lib/tenant/load-published-site) and
    // renders a noindexed "Site not found" page instead — but this
    // section used to list every is_published row on that flag alone,
    // which is how dead verification/demo sites fed Search Console's
    // "Excluded by 'noindex' tag" report (40 pages, Dec 24, 2026).
    // Resolve each candidate through the renderer's own loader and
    // list only the sites it would serve, at the snapshot's live
    // subdomain, with the snapshot's own published pages.
    const emitted = new Set<string>();
    for (const site of published) {
      let loaded: Awaited<ReturnType<typeof loadServableSiteBySubdomain>> = null;
      try {
        loaded = await loadServableSiteBySubdomain(site.subdomain);
      } catch (err) {
        console.error('[sitemap] tenant servability check failed:', err);
      }
      if (!loaded) continue;
      const lastModified = new Date(site.updated_at || Date.now());
      const base = `${PUBLIC_SITE_ORIGIN}/sites/${loaded.subdomain}`;
      if (!emitted.has(base)) {
        emitted.add(base);
        tenantSiteRoutes.push({
          url: base,
          lastModified,
          changeFrequency: 'weekly' as const,
          priority: 0.75,
        });
      }
      const pages = Array.isArray(loaded.config?.pages) ? loaded.config.pages : [];
      for (const page of pages) {
        const raw = typeof page?.slug === 'string' ? page.slug.trim() : '';
        if (!raw || raw === '/') continue;
        if (page?.seo?.noindex === true) continue;
        const slug = raw.startsWith('/') ? raw : `/${raw}`;
        const url = `${base}${slug}`;
        if (emitted.has(url)) continue;
        emitted.add(url);
        tenantSiteRoutes.push({
          url,
          lastModified,
          changeFrequency: 'weekly' as const,
          priority: 0.7,
        });
      }
    }
  } catch (err) {
    console.error('[sitemap] tenant site discovery failed:', err);
  }

  const seen = new Set<string>();
  return [
    ...staticRoutes,
    ...trustAndBuyerRoutes,
    ...programRoutes,
    ...hostShopRegionRoutes,
    ...hvacEmployerRoutes,
    ...employerTalentRoutes,
    ...staticBlogRoutes,
    ...databaseBlogRoutes,
    ...hostShopRoutes,
    ...tenantSiteRoutes,
  ].filter((entry) => {
    if (seen.has(entry.url)) return false;
    seen.add(entry.url);
    return true;
  });
}
