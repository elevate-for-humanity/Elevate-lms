import type { MetadataRoute } from 'next';
import { PUBLIC_ROUTE_REGISTRY, PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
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

/**
 * Canonical public sitemap authority.
 *
 * The hand-maintained route registry covers stable marketing/legal routes. Public
 * program records and blog posts are additive so Google discovery cannot silently
 * omit valid dynamic content. Private dashboards, authentication routes and APIs
 * are intentionally excluded.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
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
  } catch {
    // A build without database credentials must still emit the static sitemap.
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
  } catch {
    // Dynamic discovery is optional during image compilation.
  }

  // Published tenant sites (Paul McIntosh's site, the Prestige Elevation
  // Hub's own site, and every other published tenant) live on their own
  // subdomains and were missing from discovery entirely. Their published
  // snapshots are the source of truth — drafts are never listed.
  let tenantSiteRoutes: MetadataRoute.Sitemap = [];
  try {
    const db = await getDb();
    const { data: publications } = await db
      .from('website_publications')
      .select('subdomain,site_config')
      .not('subdomain', 'is', null);

    tenantSiteRoutes = (publications ?? []).flatMap((publication: any) => {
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
        paths.add(slug.startsWith('/') ? slug : `/${slug}`);
      }
      return [...paths].map((path) => ({
        url: `${origin}${path === '/' ? '' : path}`,
        changeFrequency: 'weekly' as const,
        priority: path === '/' ? 0.8 : 0.6,
      }));
    });
  } catch {
    // Tenant discovery is optional during image compilation.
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
