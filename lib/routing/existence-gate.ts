import { getAdminClient } from '@/lib/supabase/admin';
import { loadPublishedSiteBySubdomain } from '@/lib/tenant/load-published-site';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';
import { meriCatalogProductForHref } from '@/lib/tenant/meri-gold-round-catalog';
import type { PublishedTenantSite } from '@/lib/tenant/site-types';
import { loadProgramForPage } from '@/lib/programs/load-program-page';

/**
 * Existence gate for the streamed renderers' not-found paths.
 *
 * The tenant renderers (app/sites/[subdomain]/[[...slug]] and
 * app/tenant-site/[[...slug]]) and the program page
 * (app/programs/[program]) learn that a URL does not exist only after an
 * async database load, and they sit inside streamed layouts (the root
 * layout's Suspense boundary, app/programs/loading.tsx). The shell —
 * with its "Loading page…" fallback — flushes with HTTP 200 before
 * notFound() resolves, so every dead tenant site, junk tenant slug and
 * junk program slug answered a soft-404: a "Site not found" page with a
 * 200 status (Search Console indexing audit, Dec 27, 2026).
 *
 * The decision therefore has to happen before rendering starts, in
 * middleware, using the very same loaders the renderers use — so the
 * gate's verdict can never drift from the renderer's. Middleware
 * rewrites a confirmed miss to a route that throws notFound()
 * synchronously (app/true-404, app/programs/true-404), which the server
 * answers with a true 404 and the app's own not-found page.
 *
 * Every check fails OPEN: a loader error or an unavailable database
 * returns 'unknown' and the request renders exactly as it did before
 * this gate existed. The gate may only ever turn a proven soft-404
 * into a true 404; it must never 404 a page that exists.
 */

export type ExistenceVerdict = 'exists' | 'missing' | 'unknown';

export type TenantRendererFamily = 'sites' | 'tenant-site';

/**
 * Pure verdict for a loaded tenant site. Mirrors the renderers exactly:
 * both renderers 404 when the normalized path is not one of the site's
 * published pages; the /sites renderer additionally synthesizes
 * Meri-Go-Round catalog product pages the builder never carried, so a
 * catalog href counts as existing there — and only there, because the
 * tenant-site renderer does not synthesize them.
 */
export function tenantPageVerdict(
  site: PublishedTenantSite | null,
  family: TenantRendererFamily,
  rawPath: string,
): 'exists' | 'missing' {
  if (!site) return 'missing';
  const path = normalizePageSlug(rawPath);
  const config = ensureComposableSiteConfig(site.config);
  if (config.pages?.some((page) => page.slug === path)) return 'exists';
  if (
    family === 'sites' &&
    site.subdomain === 'meri-gold-round' &&
    meriCatalogProductForHref(path)
  ) {
    return 'exists';
  }
  return 'missing';
}

export async function checkTenantPage(
  family: TenantRendererFamily,
  subdomain: string,
  rawPath: string,
): Promise<ExistenceVerdict> {
  try {
    const site = await loadPublishedSiteBySubdomain(subdomain);
    return tenantPageVerdict(site, family, rawPath);
  } catch {
    return 'unknown';
  }
}

/**
 * Resolve a customer-owned host to its tenant slug, mirroring the
 * custom-host branch of lib/tenant/get-tenant-slug (which reads the
 * slug from request headers and so cannot run in middleware). Returns
 * null only for a CONFIRMED absence — no active domain mapping, no
 * published website, or no published snapshot. Any infrastructure
 * failure returns 'unknown' so the gate fails open.
 */
export async function resolveTenantSlugForCustomHost(
  host: string,
): Promise<string | null | 'unknown'> {
  try {
    const db = await getAdminClient();
    if (!db) return 'unknown';

    const { data: domain, error: domainError } = await db
      .from('website_domains')
      .select('website_id, status')
      .ilike('hostname', host)
      .eq('status', 'active')
      .maybeSingle();
    if (domainError) return 'unknown';
    if (!domain?.website_id) return null;

    const { data: website, error: websiteError } = await db
      .from('user_websites')
      .select('id, is_published')
      .eq('id', domain.website_id)
      .eq('is_published', true)
      .maybeSingle();
    if (websiteError) return 'unknown';
    if (!website) return null;

    const snapshot = await loadPublishedWebsiteSnapshot(db, {
      websiteId: domain.website_id,
    });
    return snapshot?.subdomain || null;
  } catch {
    return 'unknown';
  }
}

/**
 * Directory names directly under app/programs. In the App Router a
 * static segment always wins over the [program] dynamic segment, so
 * these slugs are served by their coded pages and never reach the
 * [program] renderer — the gate must not judge them by the program
 * loader (several, e.g. 'catalog', are not programs at all). Keep this
 * list in step with the app/programs directory when a coded program
 * page is added. 'true-404' is the gate's own rewrite target.
 */
export const CODED_PROGRAM_SEGMENTS: ReadonlySet<string> = new Set([
  'barber-apprenticeship',
  'bookkeeping',
  'business',
  'catalog',
  'cdl-training',
  'cna',
  'cosmetology-apprenticeship',
  'cpr-first-aid',
  'electrical',
  'enchanted-hearts-cna-fast-track',
  'enchanted-hearts-cna-qma-remediation',
  'enchanted-hearts-cpr-certification',
  'enchanted-hearts-cpr-instructor',
  'enchanted-hearts-qma-insulin',
  'enchanted-hearts-skills-lab',
  'enchanted-hearts-tb-validation',
  'esthetician',
  'esthetician-apprenticeship',
  'financial-literacy',
  'forklift',
  'healthcare',
  'healthcare-training',
  'home-health-aide',
  'hvac-technician',
  'medical-assistant',
  'nail-technician-apprenticeship',
  'peer-recovery-specialist',
  'personal-services',
  'plumbing',
  'qma',
  'selfish-inc',
  'skilled-trades',
  'technology',
  'true-404',
]);

/**
 * The dynamic program slug a pathname addresses, or null when the path
 * is not the [program] page itself. Only the exact program page is
 * gated: the [program] subroutes have their own behaviors (apply
 * redirects unconditionally, for one) that this gate does not judge.
 */
export function dynamicProgramSlug(pathname: string): string | null {
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length !== 2 || segments[0] !== 'programs') return null;
  const slug = segments[1].toLowerCase();
  if (CODED_PROGRAM_SEGMENTS.has(slug)) return null;
  return slug;
}

/**
 * Program-page verdict from the renderer's own loader
 * (lib/programs/load-program-page): the page 404s exactly when the
 * loader returns null — confirmed absence, or an outage with no
 * governed static fallback — so the gate mirrors it one for one.
 */
export async function checkProgramPage(slug: string): Promise<ExistenceVerdict> {
  try {
    const loaded = await loadProgramForPage(slug);
    return loaded ? 'exists' : 'missing';
  } catch {
    return 'unknown';
  }
}
