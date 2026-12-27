import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { PUBLIC_ROUTE_REGISTRY, PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import { isSupersonicHost, SUPERSONIC_SITEMAP } from '@/lib/tax-software/supersonic-discovery';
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

// A custom tenant domain belongs in the platform sitemap only while the
// platform actually serves it. A domain held elsewhere (proven live
// Dec 27, 2026: curvaturebodysculpting.store answers with Shopify's
// robots.txt behind a 402 hold while its website_domains row still reads
// active) would put foreign URLs into the canonical sitemap. The proof is
// the platform's own robots.txt, which every platform-served host returns
// pointing back at the canonical sitemap. Only a definitive foreign answer
// excludes a domain; transient fetch failures keep it (fail-open) so a
// network blip cannot drop a live tenant, and the domain returns to the
// sitemap on its own once it serves the platform again.
async function servesPlatformSitemap(host: string): Promise<boolean> {
  try {
    const response = await fetch(`https://${host}/robots.txt`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status !== 200) return true;
    const body = await response.text();
    return body.includes(`Sitemap: ${PUBLIC_SITE_ORIGIN}/sitemap.xml`);
  } catch {
    return true;
  }
}


/**
 * Canonical public sitemap authority.
 *
 * The hand-maintained route registry covers stable marketing/legal routes. Public
 * program records and blog posts are additive so Google discovery cannot silently
 * omit valid dynamic content. Private dashboards, authentication routes and APIs
 * are intentionally excluded.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // Supersonic Fast Cash's own domain serves its own sitemap — the eight
  // confirmed tax URLs on supersonicfastcash.org — not the platform's.
  const requestHost = (await headers()).get('host');
  if (isSupersonicHost(requestHost)) return SUPERSONIC_SITEMAP;

  // Storefront pages are served and indexed on store.elevateforhumanity.org;
  // www only redirects them, so they belong to the Store sitemap.
  const isStoreHostPath = (path: string) => path === '/store' || path.startsWith('/store/');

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

  const programRoutes: MetadataRoute.Sitemap = [...STATIC_PROGRAM_MAP.keys()]
    .filter((slug) => publishedProgramSlugs.has(slug))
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
  // itself). Published hosted sites are discovered from the database — never
  // hand-listed — both at their /sites/<subdomain> path on the main origin
  // and at every active custom domain attached to them.
  let tenantSiteRoutes: MetadataRoute.Sitemap = [];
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
    tenantSiteRoutes = published.map((site: any) => ({
      url: `${PUBLIC_SITE_ORIGIN}/sites/${site.subdomain}`,
      lastModified: new Date(site.updated_at || Date.now()),
      changeFrequency: 'weekly' as const,
      priority: 0.75,
    }));
    const siteIds = published.map((site: any) => site.id);
    if (siteIds.length > 0) {
      const { data: domains } = await db
        .from('website_domains')
        .select('hostname, website_id, updated_at')
        .eq('status', 'active')
        .in('website_id', siteIds);
      const domainHosts = [
        ...new Set(
          (domains ?? [])
            .map((domain: any) =>
              typeof domain.hostname === 'string' ? domain.hostname.trim().toLowerCase() : '',
            )
            .filter((host: string) => host.length > 0),
        ),
      ];
      const serving = new Map<string, boolean>();
      await Promise.all(
        domainHosts.map(async (host) => {
          serving.set(host, await servesPlatformSitemap(host));
        }),
      );
      const primaryHostBySite = new Map<string, string>();
      for (const domain of domains ?? []) {
        if (typeof domain.hostname !== 'string' || domain.hostname.trim().length === 0) continue;
        const host = domain.hostname.trim().toLowerCase();
        if (!serving.get(host)) {
          console.error(
            `[sitemap] custom domain ${host} does not serve the platform; excluded from the platform sitemap`,
          );
          continue;
        }
        tenantSiteRoutes.push({
          url: `https://${host}/`,
          lastModified: new Date(domain.updated_at || Date.now()),
          changeFrequency: 'weekly' as const,
          priority: 0.8,
        });
        const existing = primaryHostBySite.get(domain.website_id);
        if (!existing || (host.startsWith('www.') && !existing.startsWith('www.'))) {
          primaryHostBySite.set(domain.website_id, host);
        }
      }
      // Every published page of every tenant site, on the site's own custom
      // domain (preferred) and on its platform /sites/<subdomain> path, so
      // search engines can discover the full site — not just its homepage.
      const { data: publications } = await db
        .from('website_publications')
        .select('website_id, site_config, published_at')
        .in('website_id', siteIds)
        .order('published_at', { ascending: false });
      const latestConfigBySite = new Map<string, any>();
      for (const pub of publications ?? []) {
        if (!latestConfigBySite.has(pub.website_id)) latestConfigBySite.set(pub.website_id, pub.site_config);
      }
      const emitted = new Set(tenantSiteRoutes.map((route) => route.url));
      for (const site of published) {
        const config = latestConfigBySite.get(site.id);
        const pages = Array.isArray(config?.pages) ? config.pages : [];
        const host = primaryHostBySite.get(site.id);
        for (const page of pages) {
          const slug = typeof page?.slug === 'string' ? page.slug.trim() : '';
          if (!slug || slug === '/' || !slug.startsWith('/')) continue;
          if (page?.seo?.noindex === true) continue;
          const candidates = [
            ...(host ? [`https://${host}${slug}`] : []),
            `${PUBLIC_SITE_ORIGIN}/sites/${site.subdomain}${slug}`,
          ];
          for (const url of candidates) {
            if (emitted.has(url)) continue;
            emitted.add(url);
            tenantSiteRoutes.push({
              url,
              lastModified: new Date(site.updated_at || Date.now()),
              changeFrequency: 'weekly' as const,
              priority: 0.7,
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('[sitemap] tenant site discovery failed:', err);
  }

  // Published tenant sites (Paul McIntosh's site, the Prestige Elevation
  // Hub's own site, and every other published tenant) live on their own
  // subdomains and were missing from discovery entirely. Their published
  // snapshots are the source of truth — drafts are never listed.
  let tenantPublicationRoutes: MetadataRoute.Sitemap = [];
  try {
    const db = await getDb();
    const { data: publications } = await db
      .from('website_publications')
      .select('subdomain,site_config,website_id')
      .not('subdomain', 'is', null);
    // Publication snapshots outlive the site itself: a retired or
    // unpublished site keeps its snapshot row, and listing its URLs here
    // would keep a superseded duplicate in search discovery. Only sites
    // that are published right now contribute routes.
    const { data: publishedSites } = await db
      .from('user_websites')
      .select('id')
      .eq('is_published', true);
    const publishedSiteIds = new Set((publishedSites ?? []).map((site: any) => site.id));

    tenantPublicationRoutes = (publications ?? []).flatMap((publication: any) => {
      if (publication.website_id && !publishedSiteIds.has(publication.website_id)) return [];
      const subdomain =
        typeof publication.subdomain === 'string' ? publication.subdomain.trim() : '';
      if (!subdomain) return [];
      const origin = `https://${subdomain}.elevateforhumanity.org`;
      const pages = Array.isArray(publication.site_config?.pages)
        ? publication.site_config.pages
        : [];
      const paths = new Set<string>(['/']);
      for (const page of pages) {
        const slug = typeof page?.slug === 'string' ? page.slug.trim() : '';
        if (!slug) continue;
        if (page?.seo?.noindex === true) continue;
        paths.add(slug.startsWith('/') ? slug : `/${slug}`);
      }
      return [...paths].map((path) => ({
        url: `${origin}${path === '/' ? '' : path}`,
        changeFrequency: 'weekly' as const,
        priority: path === '/' ? 0.8 : 0.6,
      }));
    });
  } catch (err) {
    console.error('[sitemap] tenant publication discovery failed:', err);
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
    ...tenantPublicationRoutes,
  ].filter((entry) => {
    if (seen.has(entry.url)) return false;
    seen.add(entry.url);
    return true;
  });
}
