import { getAdminClient } from '@/lib/supabase/admin';
import { createPublicClient } from '@/lib/supabase/public';
import { loadPublishedSiteBySubdomain } from '@/lib/tenant/load-published-site';
import { loadPublishedWebsiteSnapshot } from '@/lib/tenant/published-website-snapshot';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';
import { meriCatalogProductForHref } from '@/lib/tenant/meri-gold-round-catalog';
import type { PublishedTenantSite } from '@/lib/tenant/site-types';
import { loadProgramForPage } from '@/lib/programs/load-program-page';
import { PROGRAMS } from '@/lib/program-registry';

/**
 * Address-correction gate for the streamed renderers' miss paths.
 *
 * The tenant renderers (app/sites/[subdomain]/[[...slug]] and
 * app/tenant-site/[[...slug]]) and the program page
 * (app/programs/[program]) learn that a URL does not exist only after
 * an async database load, and they sit inside streamed layouts (the
 * root layout's Suspense boundary, app/programs/loading.tsx), so their
 * notFound() answered a soft-404: a "Site not found" page with HTTP
 * 200. The first fix (Dec 27, 2026) turned those into true 404s in
 * middleware. The owner overruled that the same evening: "I don't
 * want not found — I want the real address corrected." A wrong
 * address is a moved or mistyped address, and moved pages keep
 * redirects — so a confirmed miss is now answered with a permanent
 * redirect (308) to the corrected real address, never a not-found
 * page.
 *
 * Corrections are deterministic only, computed from the platform's
 * own records — the renderers' loaders, the published-site registry
 * (website_publications), the registered custom domains
 * (website_domains), and the canonical program registry plus the
 * published programs table:
 *
 * - A tenant address whose site or page closely matches a real
 *   published one (slug similarity over the published set, unique
 *   best match with a clear margin) redirects to that real address.
 * - A junk page under a live tenant site redirects to the matching
 *   real page of that site, or to the site's home.
 * - A mistyped custom domain that closely matches a registered one
 *   redirects to that domain (same page when it exists there, else
 *   that site's home).
 * - A junk or moved /programs/<slug> redirects to the real program
 *   when a deterministic match exists — verified through the
 *   renderer's own loader before redirecting — and otherwise to the
 *   programs index (/programs).
 * - A dead tenant address with no real counterpart redirects to the
 *   platform home (www.elevateforhumanity.org).
 *
 * Every check fails OPEN: a loader error or an unavailable database
 * returns 'unknown' / null and the request renders exactly as it did
 * before this gate existed. The gate may only ever redirect a proven
 * miss, and only to an address it has itself verified exists; it
 * must never redirect a page that exists, and never redirect on
 * uncertainty.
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
 * page is added.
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

/* ------------------------------------------------------------------ */
/* Deterministic slug correction (pure)                                */
/* ------------------------------------------------------------------ */

/** A slug with every separator removed: 'legacy-83' → 'legacy83'. */
export function compactSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

/**
 * Similarity between two slugs in [0, 1], from the stronger of two
 * deterministic measures over the compact (separator-free) forms:
 * the Levenshtein ratio, and the containment ratio when one compact
 * form contains the other (a truncated or extended address, e.g.
 * 'legacy83' inside 'legacy83business').
 */
export function slugSimilarity(a: string, b: string): number {
  const ca = compactSlug(a);
  const cb = compactSlug(b);
  if (!ca || !cb) return 0;
  if (ca === cb) return 1;
  const levRatio = 1 - levenshtein(ca, cb) / Math.max(ca.length, cb.length);
  let containment = 0;
  if (ca.includes(cb) || cb.includes(ca)) {
    containment = Math.min(ca.length, cb.length) / Math.max(ca.length, cb.length);
  }
  return Math.max(levRatio, containment);
}

const CORRECTION_MIN_SCORE = 0.66;
const CORRECTION_CONTAINMENT_MIN = 0.5;
const CORRECTION_MIN_MARGIN = 0.05;

/**
 * The one real slug a wrong slug was meant to be, or null when there
 * is no deterministic answer. A candidate qualifies only as the
 * UNIQUE best score with a clear margin over the runner-up, and only
 * above a strict floor: a Levenshtein-grade score of 0.66, or a
 * containment (truncated/extended address) score of 0.5. Ties and
 * near-ties return null — an ambiguous correction is no correction,
 * and the caller falls back to the family's real home address.
 */
export function bestSlugCorrection(
  input: string,
  candidates: readonly string[],
): string | null {
  const needle = input.toLowerCase();
  const ca = compactSlug(needle);
  let best: string | null = null;
  let bestScore = 0;
  let bestLev = 0;
  let bestContainment = 0;
  let secondScore = 0;
  for (const candidate of candidates) {
    const cand = candidate.toLowerCase();
    if (cand === needle) return cand;
    const cb = compactSlug(cand);
    if (!ca || !cb) continue;
    const lev =
      ca === cb ? 1 : 1 - levenshtein(ca, cb) / Math.max(ca.length, cb.length);
    const containment =
      ca.includes(cb) || cb.includes(ca)
        ? Math.min(ca.length, cb.length) / Math.max(ca.length, cb.length)
        : 0;
    const score = Math.max(lev, containment);
    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestLev = lev;
      bestContainment = containment;
      best = cand;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }
  if (!best) return null;
  if (bestScore - secondScore < CORRECTION_MIN_MARGIN) return null;
  if (bestLev >= CORRECTION_MIN_SCORE) return best;
  if (bestContainment >= CORRECTION_CONTAINMENT_MIN) return best;
  return null;
}

/**
 * The corrected page path for a junk page under a LIVE tenant site:
 * the real page whose slug the wrong one closely matches, else the
 * site's home ('/'). Returns null when the requested page exists (no
 * correction needed) or the site itself did not load — site-level
 * correction is the async layer's job, not this pure function's.
 */
export function tenantPageCorrection(
  site: PublishedTenantSite | null,
  family: TenantRendererFamily,
  rawPath: string,
): string | null {
  if (!site) return null;
  if (tenantPageVerdict(site, family, rawPath) === 'exists') return null;
  const wanted = normalizePageSlug(rawPath).replace(/^\//, '');
  // The site's own home cannot be corrected to itself: a site whose
  // config somehow lacks a home page renders as before rather than
  // redirecting in a circle.
  if (!wanted) return null;
  const config = ensureComposableSiteConfig(site.config);
  const pageSlugs = (config.pages ?? [])
    .map((page) => page.slug)
    .filter((slug) => slug !== '/');
  const match = bestSlugCorrection(wanted, pageSlugs.map((slug) => slug.replace(/^\//, '')));
  return match ? `/${match}` : '/';
}

/**
 * The real program a wrong /programs/<slug> was meant to be, chosen
 * from the given candidate set (canonical registry ∪ published rows),
 * or null when no deterministic match exists. Pure: the async layer
 * verifies the winner through the renderer's loader before any
 * redirect is issued.
 */
export function programCorrectionTarget(
  slug: string,
  candidates: readonly string[],
): string | null {
  return bestSlugCorrection(slug, candidates);
}

/* ------------------------------------------------------------------ */
/* Correction resolution (async, fail-open)                            */
/* ------------------------------------------------------------------ */

export type TenantCorrection =
  | { kind: 'tenant'; subdomain: string; path: string }
  | { kind: 'platform-home' };

/**
 * True when the requested subdomain is itself a genuinely published
 * address (present verbatim in website_publications). Such an address
 * must never be "corrected" to the platform home merely because the
 * published-site loader refused it — the loader's refusal can be an
 * owner-entitlement/access check failing on a real, published site
 * (the paul.elevateforhumanity.org incident, Dec 28, 2026: the site
 * was published, but its owner's website-builder subscription sat on
 * a different one of his accounts, so the loader returned null and
 * the gate silently redirected his live address to the platform
 * home). A published address whose loader fails is uncertainty, and
 * the gate fails OPEN on uncertainty: no correction, the request
 * renders exactly as it did before this gate existed.
 */
export function isExactPublishedSlug(
  subdomain: string,
  publishedSlugs: readonly string[],
): boolean {
  const needle = subdomain.trim().toLowerCase();
  if (!needle) return false;
  return publishedSlugs.some((slug) => slug.trim().toLowerCase() === needle);
}

export type ProgramCorrection = { kind: 'program'; slug: string } | { kind: 'index' };

export type CustomHostCorrection =
  | { kind: 'host'; host: string; path: string }
  | { kind: 'platform-home' };

/** Every published tenant subdomain, from the publication registry
 * the renderers' loader reads. Null on any failure (fail open). */
async function listPublishedTenantSlugs(): Promise<string[] | null> {
  try {
    const db = await getAdminClient();
    if (!db) return null;
    const { data, error } = await db
      .from('website_publications')
      .select('subdomain');
    if (error || !data) return null;
    return [
      ...new Set(
        data
          .map((row) => (row.subdomain || '').trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
  } catch {
    return null;
  }
}

/** Candidate program slugs: the canonical registry's active entries
 * plus every published, active programs row. Null only when neither
 * source is available (the registry is static code, so in practice
 * this never fails closed). */
async function listProgramCandidates(): Promise<string[] | null> {
  const candidates = new Set(
    PROGRAMS.filter((program) => program.active).map((program) => program.slug),
  );
  try {
    const db = createPublicClient();
    if (db) {
      const { data, error } = await db
        .from('programs')
        .select('slug')
        .eq('published', true)
        .eq('is_active', true)
        .neq('status', 'archived');
      if (!error && data) {
        for (const row of data) {
          if (row.slug) candidates.add(row.slug.toLowerCase());
        }
      }
    }
  } catch {
    // The registry alone remains a governed candidate set.
  }
  return candidates.size ? [...candidates] : null;
}

/**
 * The corrected address for a confirmed tenant miss, in tenant
 * terms: the real site (its published subdomain) and the real page
 * path on it. Returns null when the page exists or any load is
 * uncertain — the request then renders exactly as before the gate.
 */
export async function resolveTenantCorrection(
  family: TenantRendererFamily,
  subdomain: string,
  rawPath: string,
): Promise<TenantCorrection | null> {
  let site: PublishedTenantSite | null;
  try {
    site = await loadPublishedSiteBySubdomain(subdomain);
  } catch {
    return null;
  }
  if (site) {
    const path = tenantPageCorrection(site, family, rawPath);
    if (path === null) return null;
    return { kind: 'tenant', subdomain: site.subdomain, path };
  }

  const slugs = await listPublishedTenantSlugs();
  if (!slugs) return null;
  // The requested address is itself published but its loader refused
  // it: fail open (render as before the gate) instead of swallowing a
  // real tenant address into the platform home. See isExactPublishedSlug.
  if (isExactPublishedSlug(subdomain, slugs)) return null;
  const match = bestSlugCorrection(subdomain, slugs);
  if (!match) return { kind: 'platform-home' };

  let matched: PublishedTenantSite | null;
  try {
    matched = await loadPublishedSiteBySubdomain(match);
  } catch {
    return null;
  }
  // The matched slug comes from the publication registry by
  // construction, so a loader refusal here is the same uncertainty:
  // fail open rather than redirecting to the platform home.
  if (!matched) return null;
  const path = tenantPageCorrection(matched, family, rawPath) ?? '/';
  return { kind: 'tenant', subdomain: matched.subdomain, path };
}

/**
 * The corrected address for a confirmed program miss: the real
 * program — verified through the renderer's own loader, so the
 * redirect can never point at an address that does not load — or
 * the programs index when no deterministic match exists. Null only
 * on uncertainty (loader failure), which renders as before.
 */
export async function resolveProgramCorrection(
  slug: string,
): Promise<ProgramCorrection | null> {
  const candidates = await listProgramCandidates();
  if (!candidates) return null;
  const match = programCorrectionTarget(slug, candidates);
  if (!match) return { kind: 'index' };
  try {
    const loaded = await loadProgramForPage(match);
    return loaded ? { kind: 'program', slug: match } : { kind: 'index' };
  } catch {
    return null;
  }
}

/**
 * The corrected address for a custom-domain request whose host is
 * confirmed unmapped, or whose page is a confirmed miss under the
 * mapped site. A mistyped host that closely matches a registered
 * active domain corrects to that domain (same page when it exists
 * there, else that site's home); a confirmed miss with no real
 * counterpart corrects to the platform home. Null when the page
 * exists or anything is uncertain.
 */
export async function resolveCustomHostCorrection(
  host: string,
  rawPath: string,
): Promise<CustomHostCorrection | null> {
  const slug = await resolveTenantSlugForCustomHost(host);
  if (slug === 'unknown') return null;

  if (slug) {
    let site: PublishedTenantSite | null;
    try {
      site = await loadPublishedSiteBySubdomain(slug);
    } catch {
      return null;
    }
    if (!site) return { kind: 'platform-home' };
    const path = tenantPageCorrection(site, 'tenant-site', rawPath);
    if (path === null) return null;
    return { kind: 'host', host, path };
  }

  // Confirmed unmapped host: look for the registered domain this one
  // was mistyped from.
  let hostnames: string[] | null;
  try {
    const db = await getAdminClient();
    if (!db) return null;
    const { data, error } = await db
      .from('website_domains')
      .select('hostname')
      .eq('status', 'active');
    if (error || !data) return null;
    hostnames = [
      ...new Set(
        data.map((row) => (row.hostname || '').trim().toLowerCase()).filter(Boolean),
      ),
    ];
  } catch {
    return null;
  }

  const matchedHost = bestSlugCorrection(host, hostnames);
  if (!matchedHost) return { kind: 'platform-home' };

  const matchedSlug = await resolveTenantSlugForCustomHost(matchedHost);
  if (matchedSlug === 'unknown') return null;
  if (!matchedSlug) return { kind: 'platform-home' };

  let matchedSite: PublishedTenantSite | null;
  try {
    matchedSite = await loadPublishedSiteBySubdomain(matchedSlug);
  } catch {
    return null;
  }
  if (!matchedSite) return { kind: 'platform-home' };
  const path = tenantPageCorrection(matchedSite, 'tenant-site', rawPath) ?? '/';
  return { kind: 'host', host: matchedHost, path };
}
