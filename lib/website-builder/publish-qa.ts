import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import type { TenantSiteConfig, TenantSitePage, TenantSiteSection } from '@/lib/tenant/site-types';
import { validateSiteConfig, type SiteValidationIssue, type SiteValidationResult } from '@/lib/tenant/site-validation';
import { validateAssetEngineProvenance } from '@/lib/website-builder/asset-engine/gate';
import { readWebsiteDesign, WEBSITE_TEMPLATES } from './design-choices';
import { PLATFORM_BRAND_CARD } from './asset-engine/platform-library';

/**
 * Publish QA hardening (owner order, Dec 25, 2026).
 *
 * Generation completing was never the same as output being publishable: a
 * generated site shipped with another business's photo as its share image,
 * pages with no pictures at all, a tight headshot blown up in a wide
 * editorial frame, and a generic scaffold palette nobody ever chose — and
 * every existing check passed it. The rules in this module are the publish
 * gate for premium builder sites. Every rule produces a named, blocking
 * error the user sees; nothing here is a warning that scrolls past.
 *
 * The gate is deliberately deterministic: it judges what the config itself
 * records (asset ownership embedded in storage paths, the brief the
 * generator wrote for each image, the palette's provenance) and, for
 * rendered-size sanity, the real pixel dimensions of the placed images.
 *
 * Asset ownership contract (owner order, Dec 25, 2026 — "make sure that it
 * doesn't inherit somebody else's pictures"):
 * - Every uploaded image belongs to exactly one website: the builder's
 *   assets route stores uploads under website-assets/{userId}/{websiteId}/,
 *   so ownership is readable from the URL itself, with no database lookup.
 * - A site may publish only (a) its own uploads, and (b) platform-brand
 *   library imagery (the platform's own /images/ tree and platform buckets),
 *   EXCEPT another business's partner library (/images/partners/{slug}/),
 *   which is shareable only with the site that declares that partner.
 * - The same contract is enforced at selection time: the builder's save
 *   route rejects any draft that references another website's upload
 *   (findCrossTenantAssets), so a cross-tenant photo cannot even enter a
 *   draft, let alone a publish.
 * - Fail-closed: a builder-standard site with no hero/share image of its
 *   own does not publish. There is no fallback to another business's
 *   photo; an empty slot is a build failure, not an inheritance.
 * - Stock quarantine: the shared stock pool (/images/heroes/, the Pexels
 *   hero pool) is generic atmosphere only. It never appears in team or
 *   about sections, and never with copy that presents its people as the
 *   business's own students, team, or work.
 *
 * Auto-correction (owner correction, Dec 25, 2026 — "Don't block
 * pictures, I didn't want that. Just leaked pictures."): the gate's
 * PICTURE rules no longer block a publish. runPublishQa first runs
 * curePublishPictures over a working copy — a leaked picture (another
 * website's upload, another business's partner photo, a hotlink) is
 * removed and substituted with the site's own picture or, for the
 * share image, the platform brand card; a missing hero/share picture
 * is filled from the site's own assets or the brand card; stock
 * presented as the business's own people is replaced with owned
 * imagery or the slot is dropped — then QA judges the corrected
 * build, and every cure is logged as a correction record (returned to
 * the caller and appended to meta.pictureSubstitutions on the saved
 * config). A picture issue the cure cannot resolve is still never a
 * block: it is converted to a "noted" correction so the publish
 * proceeds and the follow-up is on the record. The two provenance
 * rules cure when they honestly can — the scaffold palette is
 * restored from the site's recorded design choice, and a portrait in
 * a wide frame gets the designed portrait treatment declared — and
 * keep their named block only when no honest automatic fix exists.
 * Non-picture rules (design clutter, structure, proportions) are
 * unchanged. Selection-time ownership (findCrossTenantAssets /
 * checkAssetSelectable) is prevention and also unchanged: the picker
 * never offers another tenant's assets in the first place.
 */

export type PublishQaContext = {
  /** The website being published; website-assets URLs embed their owner. */
  websiteId?: string;
  /** The site's owning user id, when the row carries one. */
  ownerUserId?: string;
};

export type SiteImagePlacement =
  | 'hero' | 'backdrop' | 'split' | 'gallery' | 'card' | 'team'
  | 'image' | 'cta' | 'logo' | 'share' | 'product' | 'program';

export type SiteImageRef = {
  url: string;
  page?: string;
  sectionId?: string;
  placement: SiteImagePlacement;
  brief?: string;
  alt?: string;
  caption?: string;
};

/**
 * The builder standard this gate enforces: premium-stamped sites and every
 * generated site. (The builder's save route stamps every editor save
 * premium, and generation stamps its output premium, so in practice this is
 * every site the builder produces. Hand-managed legacy configs that never
 * pass through the builder keep their own composition.)
 */
export function isBuilderStandard(config: TenantSiteConfig): boolean {
  return config.meta?.designQuality === 'premium' || Boolean(text(config.meta?.generatedBy));
}

/** Placements a visitor reads as the site's own editorial imagery. */
const EDITORIAL_PLACEMENTS: ReadonlySet<SiteImagePlacement> = new Set([
  'hero', 'backdrop', 'split', 'gallery', 'card', 'team', 'image', 'cta', 'logo', 'share',
]);

/** Pages where imagery is not the point (legal text, the contact form). */
const TEXT_FIRST_PAGE = /^\/(?:user-agreement|refund-policy|privacy(?:-policy)?|terms(?:-of-service)?|accessibility|contact)(?:\/|$)/;

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function itemsOf(section: TenantSiteSection): Array<Record<string, unknown>> {
  return Array.isArray(section.content?.items)
    ? section.content.items.filter((item) => item && typeof item === 'object') as Array<Record<string, unknown>>
    : [];
}

/**
 * The images the public renderer actually displays, with the placement each
 * one renders in. This intentionally mirrors PublicTenantComposableSite:
 * a gallery section renders only its items (a stray content.image on a
 * gallery renders nothing), and legacy homepage/program fields are not
 * page imagery.
 */
export function collectSiteImages(config: TenantSiteConfig): SiteImageRef[] {
  const refs: SiteImageRef[] = [];
  const push = (url: unknown, placement: SiteImagePlacement, extra: Partial<SiteImageRef> = {}) => {
    const value = text(url);
    if (value) refs.push({ url: value, placement, ...extra });
  };

  push(config.branding?.logoImage, 'logo');
  push(config.homepage?.heroImage, 'share', { alt: text(config.homepage?.heroImageAlt) });

  for (const product of config.products || []) push(product.image, 'product', { alt: text(product.imageAlt) });
  for (const program of config.programs || []) push(program.image, 'program');

  for (const page of config.pages || []) {
    for (const section of page.sections || []) {
      if (section.visible === false) continue;
      const at = { page: page.slug, sectionId: section.id };
      const brief = text(section.content?.imageBrief);
      const alt = text(section.content?.imageAlt) || text(section.content?.alt);
      const caption = text(section.content?.imageCaption) || text(section.content?.caption);
      const itemExtra = (item: Record<string, unknown>) => ({
        ...at,
        alt: text(item.imageAlt) || text(item.alt),
        caption: text(item.caption) || text(item.imageCaption),
      });
      if (section.type === 'hero') {
        push(section.content?.image, 'hero', { ...at, brief, alt, caption });
        push(section.content?.backdropImage, 'backdrop', { ...at, brief, alt, caption });
      } else if (section.type === 'rich_text') {
        push(section.content?.image, section.settings?.layout === 'split' ? 'split' : 'image', { ...at, brief, alt, caption });
      } else if (section.type === 'cta') {
        push(section.content?.image, 'cta', { ...at, brief, alt, caption });
      } else if (section.type === 'image') {
        push(section.content?.image, 'image', { ...at, brief, alt, caption });
      } else if (section.type === 'gallery') {
        for (const item of itemsOf(section)) push(item.image, 'gallery', itemExtra(item));
      } else if (section.type === 'team') {
        for (const item of itemsOf(section)) push(item.image, 'team', itemExtra(item));
      } else if (section.type === 'features' || section.type === 'services' || section.type === 'pricing') {
        for (const item of itemsOf(section)) push(item.image, 'card', itemExtra(item));
      } else if (section.type === 'products') {
        for (const item of itemsOf(section)) push(item.image, 'product', itemExtra(item));
      }
    }
  }
  return refs;
}

export type ImageSource =
  | { kind: 'own-asset'; userId: string; websiteId: string }
  | { kind: 'site-asset'; userId: string; websiteId: string }
  | { kind: 'partner'; slug: string }
  | { kind: 'platform' }
  | { kind: 'relative' }
  | { kind: 'external' }
  | { kind: 'inline' };

const PLATFORM_HOSTS = (() => {
  const hosts = new Set<string>(['elevateforhumanity.org', 'www.elevateforhumanity.org']);
  try { hosts.add(new URL(PLATFORM_DEFAULTS.siteUrl).hostname); } catch { /* defaults above suffice */ }
  return hosts;
})();

function isPlatformHost(hostname: string) {
  return PLATFORM_HOSTS.has(hostname) || hostname.endsWith('.elevateforhumanity.org');
}

/**
 * Where an image actually comes from. Uploads through the builder's assets
 * route live under website-assets/{userId}/{websiteId}/… — ownership is in
 * the path, so it is checkable without a database read. Partner photography
 * lives under /images/partners/{slug}/… and belongs to that named business.
 */
export function classifyImageSource(rawUrl: string): ImageSource {
  const url = rawUrl.trim();
  if (/^(?:data|blob):/i.test(url)) return { kind: 'inline' };

  let path = url;
  let hostname = '';
  if (/^https?:\/\//i.test(url)) {
    try {
      const parsed = new URL(url);
      hostname = parsed.hostname.toLowerCase();
      path = parsed.pathname;
      if (hostname.endsWith('.supabase.co')) {
        const asset = path.match(/^\/storage\/v1\/object\/public\/website-assets\/([^/]+)\/([^/]+)\//);
        if (asset) return { kind: 'site-asset', userId: asset[1], websiteId: asset[2] };
        if (path.startsWith('/storage/v1/object/public/')) return { kind: 'platform' };
        return { kind: 'external' };
      }
      if (!isPlatformHost(hostname)) return { kind: 'external' };
    } catch {
      return { kind: 'external' };
    }
  } else if (!url.startsWith('/')) {
    return { kind: 'external' };
  }

  const partner = path.match(/\/images\/partners\/([^/]+)\//);
  if (partner) return { kind: 'partner', slug: partner[1].toLowerCase() };
  return hostname ? { kind: 'platform' } : { kind: 'relative' };
}

/**
 * The shared stock pool: the platform's licensed stock photography served
 * from the heroes tree (the Pexels pool the Dec 25 generation drew from).
 * Stock is generic atmosphere only — see the quarantine rules in
 * validatePublishQuality.
 */
export function isStockPoolImage(rawUrl: string): boolean {
  let path = rawUrl.trim();
  if (/^https?:\/\//i.test(path)) {
    try { path = new URL(path).pathname; } catch { return false; }
  }
  return /(?:^|\/)images\/(?:images\/)?heroes\//.test(path);
}

/**
 * Selection-time ownership check: the named cross-tenant asset issues in a
 * config, and nothing else. The publish gate reports these among its other
 * rules; the builder's save route calls this on every save so a photo
 * uploaded to a different website cannot even enter a draft.
 */
export function findCrossTenantAssets(config: TenantSiteConfig, context: PublishQaContext = {}): SiteValidationIssue[] {
  const issues: SiteValidationIssue[] = [];
  for (const ref of collectSiteImages(config)) {
    const source = classifyImageSource(ref.url);
    if (source.kind !== 'site-asset') continue;
    const wrongSite = Boolean(context.websiteId) && source.websiteId !== context.websiteId;
    const wrongOwner = Boolean(context.ownerUserId) && source.userId !== context.ownerUserId;
    if (wrongSite || wrongOwner) {
      issues.push({
        severity: 'error', code: 'cross_tenant_asset', page: ref.page, sectionId: ref.sectionId,
        message: 'This image was uploaded to a different website. Upload it to this website before publishing — one site cannot publish another site’s uploaded photos.',
      });
    }
  }
  return issues;
}

export type AssetSelectability = { ok: true } | { ok: false; code: string; message: string };

/**
 * May the builder select this image for this site at all? Encodes the
 * ownership contract for selection surfaces (the asset picker, generation
 * resolvers, operator tooling): the site's own uploads and the shareable
 * platform-brand library are selectable; another website's uploads,
 * another business's partner library, hotlinks, and inline blobs are not.
 */
export function checkAssetSelectable(rawUrl: string, context: PublishQaContext & { partnerSlug?: string } = {}): AssetSelectability {
  const source = classifyImageSource(rawUrl);
  switch (source.kind) {
    case 'site-asset': {
      const wrongSite = Boolean(context.websiteId) && source.websiteId !== context.websiteId;
      const wrongOwner = Boolean(context.ownerUserId) && source.userId !== context.ownerUserId;
      return wrongSite || wrongOwner
        ? { ok: false, code: 'cross_tenant_asset', message: 'This image was uploaded to a different website and cannot be selected for this site.' }
        : { ok: true };
    }
    case 'partner':
      return context.partnerSlug && source.slug === context.partnerSlug.toLowerCase()
        ? { ok: true }
        : { ok: false, code: 'partner_image_not_owned', message: `This photo belongs to a different business (the “${source.slug}” partner library) and cannot be selected for this site.` };
    case 'external':
      return { ok: false, code: 'external_image_host', message: 'This image is hosted outside the platform, so its ownership cannot be verified. Upload it to this website instead.' };
    case 'inline':
      return { ok: false, code: 'external_image_host', message: 'This image is embedded inline rather than stored with a website. Upload it to this website instead.' };
    default:
      return { ok: true };
  }
}

/**
 * The un-chosen scaffold palette observed in production on Dec 25, 2026
 * (the "Flat UI" starter set: Peter River / Emerald / Sun Flower / Clouds).
 * A site whose branding still carries this set never had a design decision
 * made for it — the generator's placeholder shipped as the brand. Deliberate
 * custom palettes (e.g. Invicta's gold) are not this and are never blocked
 * for being custom; only the placeholder signature is.
 */
const SCAFFOLD_PALETTE = {
  primaryColor: '#3498db',
  secondaryColor: '#2ecc71',
  accentColor: '#f1c40f',
  backgroundColor: '#ecf0f1',
} as const;

/**
 * Copy that presents pictured people as the business's own — used by the
 * stock quarantine in validatePublishQuality and by the picture cure,
 * which must never substitute or promote a stock photo into a slot
 * whose words claim its people as the business's own.
 */
const OWN_PEOPLE_CLAIM = /\bour\b[^.!?]{0,40}\b(?:students?|graduates?|apprentices?|team|staff|instructors?|trainers?|barbers?|stylists?|estheticians?|nurses?|chefs?|mechanics?|technicians?|crew|members?)\b|\bmeet (?:our|the)\b|\bstudents? (?:at|of)\b/i;

function flattenStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => flattenStrings(item, out));
  else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach((item) => flattenStrings(item, out));
  return out;
}

function backgroundValue(value: unknown): string {
  return text(value).toLowerCase();
}

/**
 * The synchronous publish-quality rules. Runs alongside validateSiteConfig
 * for builder-standard sites (premium-stamped or generated). Every issue
 * is an error: the publish is blocked until it is fixed.
 */
export function validatePublishQuality(config: TenantSiteConfig, context: PublishQaContext = {}): SiteValidationIssue[] {
  if (!isBuilderStandard(config)) return [];
  const issues: SiteValidationIssue[] = [];
  const refs = collectSiteImages(config);
  const declaredPartner = text(config.meta?.partnerSlug).toLowerCase();

  // --- Asset ownership and sourcing -------------------------------------
  for (const ref of refs) {
    const source = classifyImageSource(ref.url);
    const where = { page: ref.page, sectionId: ref.sectionId };
    if (source.kind === 'site-asset') {
      const wrongSite = Boolean(context.websiteId) && source.websiteId !== context.websiteId;
      const wrongOwner = Boolean(context.ownerUserId) && source.userId !== context.ownerUserId;
      if (wrongSite || wrongOwner) {
        issues.push({
          severity: 'error', code: 'cross_tenant_asset', ...where,
          message: 'This image was uploaded to a different website. Upload it to this website before publishing — one site cannot publish another site’s uploaded photos.',
        });
        continue;
      }
    }
    // Section imagery is covered by site-validation's cross_tenant_partner_image
    // rule (with the same declared-partner exemption). This rule covers the
    // imagery that lives outside sections: the logo, the share/hero fallback,
    // and the product/program catalogs.
    if (source.kind === 'partner' && !ref.page && source.slug !== declaredPartner) {
      issues.push({
        severity: 'error', code: 'partner_image_not_owned', ...where,
        message: `This photo belongs to a different business (the “${source.slug}” partner library). A website can only publish its own photos or the platform library — remove it or upload the site’s own photo.`,
      });
    }
    if (source.kind === 'external' && EDITORIAL_PLACEMENTS.has(ref.placement)) {
      issues.push({
        severity: 'error', code: 'external_image_host', ...where,
        message: 'This image is hotlinked from outside the platform, so its ownership cannot be verified. Upload the image to this website before publishing.',
      });
    }
    if (source.kind === 'inline') {
      issues.push({
        severity: 'error', code: 'external_image_host', ...where,
        message: 'This image is embedded inline rather than stored with the website. Upload the image to this website before publishing.',
      });
    }
    if (ref.placement === 'team' && source.kind !== 'site-asset') {
      if (isStockPoolImage(ref.url)) {
        issues.push({
          severity: 'error', code: 'stock_in_team_section', ...where,
          message: 'This team photo comes from the shared stock pool. Stock photography is generic atmosphere only — it can never stand in for a real person on this business’s team. Upload the person’s own photo.',
        });
      } else {
        issues.push({
          severity: 'error', code: 'team_image_not_owned', ...where,
          message: 'A named person’s photo must be uploaded to this website. Team photos cannot come from the shared library or an outside link, so a stand-in is never published as a real person.',
        });
      }
    }
    if (ref.placement === 'logo' && (source.kind === 'external' || source.kind === 'partner')) {
      issues.push({
        severity: 'error', code: 'logo_image_not_owned', ...where,
        message: 'The logo image must be uploaded to this website or left empty for a text logo — it cannot be another business’s image or an outside link.',
      });
    }
  }

  // --- Stock quarantine -----------------------------------------------------
  // The shared stock pool is generic atmosphere only. It never illustrates
  // the business's own story (the About page), and its people are never
  // presented — by caption, alt text, or the generator's brief — as the
  // business's own students, team, or work. Team placements are handled in
  // the ownership loop above (stock_in_team_section).
  for (const ref of refs) {
    if (!isStockPoolImage(ref.url) || ref.placement === 'team') continue;
    const where = { page: ref.page, sectionId: ref.sectionId };
    if (ref.page === '/about' && ['hero', 'backdrop', 'split', 'image', 'gallery', 'card'].includes(ref.placement)) {
      issues.push({
        severity: 'error', code: 'stock_on_about_page', ...where,
        message: 'This About-page photo comes from the shared stock pool. The About page tells this business’s own story — illustrate it with the business’s own photos, not stock.',
      });
      continue;
    }
    if (EDITORIAL_PLACEMENTS.has(ref.placement)) {
      const claim = `${ref.alt || ''} ${ref.caption || ''} ${ref.brief || ''}`;
      if (OWN_PEOPLE_CLAIM.test(claim)) {
        issues.push({
          severity: 'error', code: 'stock_presented_as_own_people', ...where,
          message: 'This shared stock photo is captioned as this business’s own people or work. Stock photography can never be presented as the business’s own students, team, or work — use the business’s own photo, or write the caption as generic atmosphere.',
        });
      }
    }
  }

  // --- Imagery presence ---------------------------------------------------
  const visiblePages = (config.pages || []).filter((page) => page.showInNavigation !== false);
  const home = visiblePages.find((page) => page.slug === '/');
  const renderedOn = (page: TenantSitePage) => refs.filter((ref) => ref.page === page.slug);
  if (home) {
    const hero = home.sections.find((section) => section.type === 'hero' && section.visible !== false);
    const heroHasImage = Boolean(
      text(hero?.content?.image) || text(hero?.content?.backdropImage) || text(config.homepage?.heroImage),
    );
    if (!heroHasImage) {
      issues.push({
        severity: 'error', code: 'premium_missing_hero_image', page: '/',
        message: 'The homepage hero has no image. Without one, the site falls back to a platform default share image that is not this business — add the site’s own hero photo before publishing.',
      });
    }
  }
  // Generated sites are held to a photographed standard: the generator may
  // not ship a site that is picture-less across most of its pages (the
  // Dec 25 site had imagery on one page of three). A deliberate text-first
  // page or two (a program index, a chooser page) is an editorial choice;
  // a broadly bare site is not. (Hand-authored premium sites keep their own
  // composition; the ownership and design rules below still bind them.)
  if (text(config.meta?.generatedBy)) {
    const counted = visiblePages.filter((page) => !TEXT_FIRST_PAGE.test(page.slug));
    const bare = counted.filter((page) => renderedOn(page).length === 0);
    if (bare.length > 0 && (counted.length - bare.length) * 2 < counted.length) {
      issues.push({
        severity: 'error', code: 'premium_pages_without_images',
        message: `Most of this site’s pages have no photograph (${bare.map((page) => page.slug).join(', ')}). A generated premium site is photographed throughout — add real imagery for these pages before publishing.`,
      });
    }
  }
  for (const page of config.pages || []) {
    for (const section of page.sections || []) {
      if (section.visible === false || section.type !== 'gallery') continue;
      const rendered = itemsOf(section).filter((item) => text(item.image)).length;
      if (rendered < 1) {
        issues.push({
          severity: 'error', code: 'gallery_without_images', page: page.slug, sectionId: section.id,
          message: 'This gallery would publish as an empty grid. Give it at least one photo, or remove the gallery section.',
        });
      }
    }
  }

  // --- Duplicate pictures -------------------------------------------------
  const byPage = new Map<string, Map<string, number>>();
  for (const ref of refs) {
    if (!ref.page || ref.placement === 'share' || ref.placement === 'logo') continue;
    const key = ref.url.split('?')[0].split('#')[0];
    const seen = byPage.get(ref.page) || new Map<string, number>();
    seen.set(key, (seen.get(key) || 0) + 1);
    byPage.set(ref.page, seen);
  }
  for (const [slug, seen] of byPage) {
    for (const [url, count] of seen) {
      if (count > 1) {
        issues.push({
          severity: 'error', code: 'duplicate_image_on_page', page: slug,
          message: `The same picture appears ${count} times on this page (${url.split('/').pop()}). Use a different photo for each placement.`,
        });
      }
    }
  }

  // --- Elizabeth's design rules ------------------------------------------
  const checkmark = /[✓✔☑✅]/;
  for (const page of config.pages || []) {
    if (checkmark.test(page.title || '')) {
      issues.push({ severity: 'error', code: 'design_checkmark_glyph', page: page.slug, message: 'Page titles cannot contain check marks — the site standard is a regular website, not a checklist.' });
    }
    for (const section of page.sections || []) {
      if (section.visible === false) continue;
      for (const phrase of flattenStrings(section.content)) {
        if (checkmark.test(phrase)) {
          issues.push({
            severity: 'error', code: 'design_checkmark_glyph', page: page.slug, sectionId: section.id,
            message: 'This content contains a check mark. Check marks and checklist styling are not part of the site design standard — rewrite the line as plain copy.',
          });
          break;
        }
      }
      const backgroundKeys = ['background', 'backgroundColor', 'bg', 'bgColor'];
      const siteBackground = backgroundValue(config.branding?.backgroundColor) || '#ffffff';
      const coloredHit = [...Object.entries(section.settings || {}), ...Object.entries(section.content || {})]
        .find(([key, value]) => backgroundKeys.includes(key) && backgroundValue(value) && backgroundValue(value) !== siteBackground);
      if (coloredHit) {
        issues.push({
          severity: 'error', code: 'design_colored_block', page: page.slug, sectionId: section.id,
          message: 'This section sets its own colored background block. Sections sit on the site’s background — remove the custom background color.',
        });
      }
      if (['features', 'services', 'pricing', 'team', 'faq'].includes(section.type)) {
        for (const item of itemsOf(section)) {
          if (text(item.badge) || text(item.chip)) {
            issues.push({
              severity: 'error', code: 'design_badge_clutter', page: page.slug, sectionId: section.id,
              message: 'An item carries a badge. Badges and checklist-style clutter are not part of the site design standard — remove the badge and let the copy speak.',
            });
            break;
          }
        }
      }
    }
  }

  // --- Silent default branding -------------------------------------------
  const branding = config.branding || ({} as TenantSiteConfig['branding']);
  const scaffoldHits = (Object.keys(SCAFFOLD_PALETTE) as Array<keyof typeof SCAFFOLD_PALETTE>)
    .filter((key) => backgroundValue(branding[key]) === SCAFFOLD_PALETTE[key]).length;
  if (scaffoldHits >= 3 && config.meta?.brandingExplicit !== true) {
    issues.push({
      severity: 'error', code: 'branding_default_palette',
      message: 'The site is still wearing the generic starter palette (the blue/green/yellow defaults nobody chose). Pick the site’s design or set its brand colors deliberately before publishing.',
    });
  }

  // --- Portraits in wide editorial frames (declared intent) ---------------
  for (const ref of refs) {
    if (!['hero', 'backdrop', 'split', 'image', 'gallery', 'cta'].includes(ref.placement)) continue;
    // A declared imageFit is the designed portrait treatment for the
    // frame (the same marker validatePublishDimensions honors): the
    // placement was chosen, not stumbled into, so it is not this defect.
    const section = (config.pages || []).find((page) => page.slug === ref.page)?.sections.find((candidate) => candidate.id === ref.sectionId);
    if (typeof section?.settings?.imageFit === 'string' && text(section.settings.imageFit) !== '') continue;
    const declared = `${ref.brief || ''} ${ref.alt || ''}`;
    if (/\b(?:headshot|portrait|selfie)\b/i.test(declared)) {
      issues.push({
        severity: 'error', code: 'headshot_in_editorial_frame', page: ref.page, sectionId: ref.sectionId,
        message: 'A headshot/portrait photo is placed in a wide editorial frame, where it renders oversized. Use the portrait in a team card, or choose a landscape photo for this section.',
      });
    }
  }

  return issues;
}

// --- Rendered-size sanity (dimension probing) -----------------------------

export type ImageSize = { width: number; height: number; format: string };

/** Parse pixel dimensions from the leading bytes of common image formats. */
export function parseImageSize(bytes: Uint8Array): ImageSize | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (start: number, length: number) => String.fromCharCode(...bytes.slice(start, start + length));
  // PNG
  if (bytes.length >= 24 && bytes[0] === 0x89 && ascii(1, 3) === 'PNG') {
    return { width: view.getUint32(16), height: view.getUint32(20), format: 'png' };
  }
  // GIF
  if (bytes.length >= 10 && ascii(0, 3) === 'GIF') {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true), format: 'gif' };
  }
  // WebP
  if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    const chunk = ascii(12, 4);
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff, format: 'webp' };
    }
    if (chunk === 'VP8L' && bytes.length >= 25) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1, format: 'webp' };
    }
    if (chunk === 'VP8X' && bytes.length >= 30) {
      const width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
      const height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
      return { width, height, format: 'webp' };
    }
    return null;
  }
  // JPEG: scan for a start-of-frame marker.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) { offset += 1; continue; }
      const marker = bytes[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const length = view.getUint16(offset + 2);
      if (length < 2) return null;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (offset + 9 > bytes.length) return null;
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5), format: 'jpeg' };
      }
      offset += 2 + length;
    }
    return null;
  }
  // SVG: vector — read declared geometry when present.
  if (bytes.length >= 5 && ascii(0, 5).includes('<')) {
    const head = new TextDecoder().decode(bytes.slice(0, 1024));
    const svg = head.match(/<svg[^>]*>/i);
    if (svg) {
      const width = svg[0].match(/width="([\d.]+)"/i);
      const height = svg[0].match(/height="([\d.]+)"/i);
      const viewBox = svg[0].match(/viewBox="([\d.\s-]+)"/i);
      if (width && height) return { width: parseFloat(width[1]), height: parseFloat(height[1]), format: 'svg' };
      if (viewBox) {
        const parts = viewBox[1].trim().split(/\s+/).map(Number);
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) return { width: parts[2], height: parts[3], format: 'svg' };
      }
      return { width: 0, height: 0, format: 'svg' }; // scales freely; no size rules apply
    }
  }
  return null;
}

function resolveProbeUrl(url: string): string | null {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return `${PLATFORM_DEFAULTS.siteUrl}${url}`;
  return null;
}

export async function probeImageSize(url: string, fetcher: typeof fetch = fetch): Promise<ImageSize | null> {
  const target = resolveProbeUrl(url);
  if (!target) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetcher(target, { signal: controller.signal });
    if (!response.ok) return null;
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > 16 * 1024 * 1024) return null;
    return parseImageSize(buffer);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const PROBED_PLACEMENTS: ReadonlySet<SiteImagePlacement> = new Set(['hero', 'backdrop', 'split', 'image']);

/**
 * Rendered-size sanity for the placements that fill large frames. A
 * portrait photograph stretched across a full-width backdrop, or a small
 * image blown up to hero size, is a publish defect — measured from the
 * image's real dimensions, never guessed.
 */
export async function validatePublishDimensions(
  config: TenantSiteConfig,
  probe: (url: string) => Promise<ImageSize | null> = probeImageSize,
): Promise<SiteValidationIssue[]> {
  if (!isBuilderStandard(config)) return [];
  const issues: SiteValidationIssue[] = [];
  const cache = new Map<string, Promise<ImageSize | null>>();
  const sizeOf = (url: string) => {
    if (!cache.has(url)) cache.set(url, probe(url).catch(() => null));
    return cache.get(url)!;
  };

  for (const ref of collectSiteImages(config)) {
    if (!PROBED_PLACEMENTS.has(ref.placement)) continue;
    const size = await sizeOf(ref.url);
    const where = { page: ref.page, sectionId: ref.sectionId };
    if (!size) {
      issues.push({
        severity: 'error', code: 'image_size_unverified', ...where,
        message: 'This image could not be read to verify its size and shape for its frame. Check the image and publish again.',
      });
      continue;
    }
    if (size.format === 'svg' || size.width === 0 || size.height === 0) continue;
    const aspect = size.width / size.height;
    const section = (config.pages || []).find((page) => page.slug === ref.page)?.sections.find((candidate) => candidate.id === ref.sectionId);
    const fullBackdrop = ref.placement === 'backdrop'
      && !(section?.settings?.backdropPosition === 'left' || section?.settings?.backdropPosition === 'right');
    if (fullBackdrop && aspect < 1.2) {
      issues.push({
        severity: 'error', code: 'image_orientation_mismatch', ...where,
        message: `This photo is ${size.width}×${size.height} (portrait/square) but it is placed as a full-width backdrop, where it will stretch and crop badly. Use a landscape photo for the backdrop.`,
      });
    }
    // A declared imageFit is the author choosing the frame treatment (the
    // designed portrait-hero pattern), and a person portrait in a wide
    // frame is already blocked by the brief rule in validatePublishQuality.
    // What remains a defect here is an extreme portrait (taller than 3:2)
    // dropped into a wide frame with no treatment declared at all.
    const fitDeclared = typeof section?.settings?.imageFit === 'string' && text(section.settings.imageFit) !== '';
    if ((ref.placement === 'hero' || ref.placement === 'split') && !fitDeclared && aspect < 0.65) {
      issues.push({
        severity: 'error', code: 'image_orientation_mismatch', ...where,
        message: `This photo is ${size.width}×${size.height} (extreme portrait) but its frame is wide and no image fit is declared, so it will render oversized and cropped. Use a landscape photo, or declare the portrait treatment for this frame.`,
      });
    }
    if ((ref.placement === 'hero' || ref.placement === 'image') && size.width < 800) {
      issues.push({
        severity: 'error', code: 'image_too_small_for_frame', ...where,
        message: `This image is only ${size.width}px wide but fills a large frame, so it will look stretched and soft. Use a photo at least 800px wide here.`,
      });
    }
  }
  return issues;
}

/**
 * One auto-correction applied by the publish gate. The shape extends the
 * asset engine's PictureSubstitution ledger entry with the gate rule
 * that fired, so a site's meta.pictureSubstitutions reads as one record
 * of cures whichever path applied them. `noted` entries are returned to
 * the caller only (never written to the ledger): the issue is on the
 * record, and the publish proceeded anyway.
 */
export type PublishCorrection = {
  code: string;
  page?: string;
  sectionId?: string;
  placement: string;
  /** The picture that was there ('' when the slot was empty). */
  from: string;
  /** The picture that is there now ('' when the slot was cleared). */
  to: string;
  action: 'substituted' | 'cleared' | 'filled' | 'noted';
  reason: string;
  at: string;
};

/**
 * The gate's picture rules. After the cure, a residual issue carrying
 * one of these codes is converted to a noted correction instead of an
 * error — a publish is never blocked over a picture. (The branding and
 * portrait-treatment rules are cured separately, inside
 * curePublishPictures, and keep their named block when no honest
 * automatic fix exists; design and structural rules are not picture
 * rules and are untouched.) The dimension rules ARE picture rules for
 * this purpose (hard-gate audit, Dec 29, 2026): a picture's size,
 * orientation, and readability-by-probe are properties of the picture,
 * so an unverifiable size, a mismatched orientation, or a too-small
 * frame fill is noted for follow-up like every other picture finding —
 * validatePublishDimensions still reports them in full; the verdict
 * no longer blocks a publish over them.
 */
const PICTURE_RULE_CODES: ReadonlySet<string> = new Set([
  'cross_tenant_asset', 'partner_image_not_owned', 'cross_tenant_partner_image',
  'external_image_host', 'team_image_not_owned', 'logo_image_not_owned',
  'stock_in_team_section', 'stock_on_about_page', 'stock_presented_as_own_people',
  'premium_missing_hero_image', 'premium_missing_image', 'premium_unresolved_image',
  'premium_pages_without_images', 'gallery_without_images', 'duplicate_image_on_page',
  'image_size_unverified', 'image_orientation_mismatch', 'image_too_small_for_frame',
]);

type ImageSlot = Omit<SiteImageRef, 'url'> & { get: () => string; set: (url: string) => void };

/**
 * Every image-bearing field the public renderer reads, with a setter —
 * the mutable mirror of collectSiteImages (same placements, same
 * traversal, plus the empty slots the cure may fill).
 */
function collectImageSlots(config: TenantSiteConfig): ImageSlot[] {
  const slots: ImageSlot[] = [];
  const push = (slot: ImageSlot) => slots.push(slot);

  push({
    placement: 'logo', get: () => text(config.branding?.logoImage),
    set: (url) => { if (config.branding) config.branding.logoImage = url; },
  });
  push({
    placement: 'share', alt: text(config.homepage?.heroImageAlt), get: () => text(config.homepage?.heroImage),
    set: (url) => { if (config.homepage) config.homepage.heroImage = url; },
  });
  for (const product of config.products || []) {
    push({ placement: 'product', alt: text(product.imageAlt), get: () => text(product.image), set: (url) => { product.image = url; } });
  }
  for (const program of config.programs || []) {
    push({ placement: 'program', get: () => text(program.image), set: (url) => { program.image = url; } });
  }

  for (const page of config.pages || []) {
    for (const section of page.sections || []) {
      if (section.visible === false || !section.content) continue;
      const content = section.content as Record<string, unknown>;
      const at = { page: page.slug, sectionId: section.id };
      const brief = text(content.imageBrief);
      const alt = text(content.imageAlt) || text(content.alt);
      const caption = text(content.imageCaption) || text(content.caption);
      const itemSlot = (item: Record<string, unknown>, placement: SiteImagePlacement) => push({
        ...at, placement,
        alt: text(item.imageAlt) || text(item.alt),
        caption: text(item.caption) || text(item.imageCaption),
        get: () => text(item.image), set: (url) => { item.image = url; },
      });
      const rawItems = Array.isArray(content.items) ? content.items.filter((item) => item && typeof item === 'object') as Array<Record<string, unknown>> : [];
      if (section.type === 'hero') {
        push({ ...at, placement: 'hero', brief, alt, caption, get: () => text(content.image), set: (url) => { content.image = url; } });
        push({ ...at, placement: 'backdrop', brief, alt, caption, get: () => text(content.backdropImage), set: (url) => { content.backdropImage = url; } });
      } else if (section.type === 'rich_text') {
        push({ ...at, placement: section.settings?.layout === 'split' ? 'split' : 'image', brief, alt, caption, get: () => text(content.image), set: (url) => { content.image = url; } });
      } else if (section.type === 'cta') {
        push({ ...at, placement: 'cta', brief, alt, caption, get: () => text(content.image), set: (url) => { content.image = url; } });
      } else if (section.type === 'image') {
        push({ ...at, placement: 'image', brief, alt, caption, get: () => text(content.image), set: (url) => { content.image = url; } });
      } else if (section.type === 'gallery') {
        for (const item of rawItems) itemSlot(item, 'gallery');
      } else if (section.type === 'team') {
        for (const item of rawItems) itemSlot(item, 'team');
      } else if (section.type === 'features' || section.type === 'services' || section.type === 'pricing') {
        for (const item of rawItems) itemSlot(item, 'card');
      } else if (section.type === 'products') {
        for (const item of rawItems) itemSlot(item, 'product');
      }
    }
  }
  return slots;
}

/**
 * The picture cure: detect → fix → log, in place, on the config it is
 * given (runPublishQa passes a working copy; the input a caller hands
 * in is never mutated by the gate itself). Returns the correction
 * records; the same records are appended to the config's
 * meta.pictureSubstitutions ledger, so the saved site carries its own
 * cure history.
 */
export function curePublishPictures(config: TenantSiteConfig, context: PublishQaContext = {}): PublishCorrection[] {
  if (!isBuilderStandard(config)) return [];
  const corrections: PublishCorrection[] = [];
  const at = new Date().toISOString();
  const record = (entry: Omit<PublishCorrection, 'at'>) => { corrections.push({ ...entry, at }); };
  const declaredPartner = text(config.meta?.partnerSlug).toLowerCase();

  const isForeignAsset = (url: string) => {
    const source = classifyImageSource(url);
    if (source.kind !== 'site-asset') return false;
    const wrongSite = Boolean(context.websiteId) && source.websiteId !== context.websiteId;
    const wrongOwner = Boolean(context.ownerUserId) && source.userId !== context.ownerUserId;
    return wrongSite || wrongOwner;
  };
  const isOwnUpload = (url: string) => classifyImageSource(url).kind === 'site-asset' && !isForeignAsset(url);
  /** The site's own usable pictures, in config order: its uploads and
   * the platform-library imagery it already carries (never stock-pool
   * photography, never another business's pictures). */
  const ownPool = () => {
    const seen = new Set<string>();
    const pool: string[] = [];
    for (const ref of collectSiteImages(config)) {
      const source = classifyImageSource(ref.url);
      const usable = source.kind === 'site-asset'
        ? !isForeignAsset(ref.url)
        : (source.kind === 'platform' || source.kind === 'relative') && !isStockPoolImage(ref.url);
      if (usable && !seen.has(ref.url)) { seen.add(ref.url); pool.push(ref.url); }
    }
    return pool;
  };
  const keyOf = (url: string) => url.split('?')[0].split('#')[0];
  /** An own picture not already rendered on this page (so a cure never
   * creates a duplicate), or '' when the site has none to spare. */
  const pickOwn = (page: string | undefined, uploadsOnly = false) => {
    const used = new Set(collectSiteImages(config).filter((ref) => ref.page === page).map((ref) => keyOf(ref.url)));
    return ownPool().filter((url) => !uploadsOnly || isOwnUpload(url)).find((url) => !used.has(keyOf(url))) || '';
  };
  const substitute = (slot: ImageSlot, code: string, reason: string, uploadsOnly = false) => {
    const from = slot.get();
    const to = pickOwn(slot.page, uploadsOnly) || (slot.placement === 'share' ? PLATFORM_BRAND_CARD : '');
    slot.set(to);
    record({
      code, page: slot.page, sectionId: slot.sectionId, placement: slot.placement, from, to,
      action: to ? 'substituted' : 'cleared', reason,
    });
  };

  // --- Leaked pictures: another site's upload, another business's
  // partner photo, a hotlink — removed and substituted, never blocked.
  for (const slot of collectImageSlots(config)) {
    const url = slot.get();
    if (!url) continue;
    const source = classifyImageSource(url);
    if (slot.placement === 'logo' && (source.kind === 'external' || source.kind === 'partner')) {
      slot.set('');
      record({
        code: 'logo_image_not_owned', page: slot.page, sectionId: slot.sectionId, placement: slot.placement,
        from: url, to: '', action: 'cleared',
        reason: 'The logo image was another business’s picture or an outside link. It was cleared — the site publishes with its text logo until its own logo is uploaded.',
      });
      continue;
    }
    if (isForeignAsset(url)) {
      substitute(slot, 'cross_tenant_asset', 'This picture was uploaded to a different website — a leaked picture. It was removed and substituted with the site’s own picture.');
      continue;
    }
    if (source.kind === 'partner' && source.slug !== declaredPartner) {
      substitute(slot, slot.page ? 'cross_tenant_partner_image' : 'partner_image_not_owned', `This picture belongs to a different business (the “${source.slug}” partner library) — a leaked picture. It was removed and substituted with the site’s own picture.`);
      continue;
    }
    if (source.kind === 'external' && EDITORIAL_PLACEMENTS.has(slot.placement)) {
      substitute(slot, 'external_image_host', 'This picture was hotlinked from outside the platform, so its ownership could not be verified. It was removed and substituted with the site’s own picture.');
      continue;
    }
    if (source.kind === 'inline') {
      substitute(slot, 'external_image_host', 'This picture was embedded inline rather than stored with the website. It was removed and substituted with the site’s own picture.');
      continue;
    }
  }

  // --- Stock presented as the business's own people: replaced with
  // owned imagery, or the slot is dropped — the misrepresentation is
  // never published, and the site is never blocked over it.
  for (const slot of collectImageSlots(config)) {
    const url = slot.get();
    if (!url) continue;
    if (slot.placement === 'team' && !isOwnUpload(url)) {
      substitute(slot, isStockPoolImage(url) ? 'stock_in_team_section' : 'team_image_not_owned', 'A named person’s photo must be the site’s own upload. The stand-in was removed and substituted with the site’s own picture, or the slot was left empty — a stranger is never published as a real person.', true);
      continue;
    }
    if (!isStockPoolImage(url)) continue;
    if (slot.page === '/about' && ['hero', 'backdrop', 'split', 'image', 'gallery', 'card'].includes(slot.placement)) {
      substitute(slot, 'stock_on_about_page', 'This About-page photo came from the shared stock pool. The About page tells the business’s own story — the stock photo was replaced with the business’s own picture, or the slot was dropped.');
      continue;
    }
    if (EDITORIAL_PLACEMENTS.has(slot.placement)) {
      const claim = `${slot.alt || ''} ${slot.caption || ''} ${slot.brief || ''}`;
      if (OWN_PEOPLE_CLAIM.test(claim)) {
        substitute(slot, 'stock_presented_as_own_people', 'This shared stock photo was captioned as the business’s own people or work. It was replaced with the business’s own picture, or the slot was dropped — stock is never presented as the business’s own students, team, or work.');
      }
    }
  }

  // --- Missing pictures are filled, never blocked: the hero/share
  // image from the site's own assets (or the platform brand card), and
  // any section the generator briefed for a picture but left empty.
  const visiblePages = (config.pages || []).filter((page) => page.showInNavigation !== false);
  const home = visiblePages.find((page) => page.slug === '/');
  if (home) {
    const heroSection = home.sections.find((section) => section.type === 'hero' && section.visible !== false);
    const heroHasImage = Boolean(
      text(heroSection?.content?.image) || text(heroSection?.content?.backdropImage) || text(config.homepage?.heroImage),
    );
    if (!heroHasImage) {
      const to = ownPool()[0] || PLATFORM_BRAND_CARD;
      if (config.homepage) config.homepage.heroImage = to;
      record({
        code: 'premium_missing_hero_image', page: '/', placement: 'share', from: '', to, action: 'filled',
        reason: 'The homepage hero had no picture of its own, so the share image would have fallen back to a platform default that is not this business. It was filled from the site’s own pictures (or the platform brand card) — a publish is never blocked over a missing picture.',
      });
    }
  }
  for (const page of config.pages || []) {
    for (const section of page.sections || []) {
      if (section.visible === false || !section.content) continue;
      if (!['hero', 'rich_text', 'cta', 'image'].includes(section.type)) continue;
      if (!text(section.content.imageBrief) || text(section.content.image)) continue;
      const to = pickOwn(page.slug);
      if (!to) continue;
      section.content.image = to;
      record({
        code: 'premium_unresolved_image', page: page.slug, sectionId: section.id,
        placement: section.type === 'hero' ? 'hero' : section.type === 'cta' ? 'cta' : 'image',
        from: '', to, action: 'filled',
        reason: 'This section was briefed for a picture but had none. It was filled from the site’s own pictures.',
      });
    }
  }

  // --- Galleries that would publish as empty grids: the picture the
  // generator placed on the section is promoted into the gallery, an
  // own picture pads it, and only a gallery with nothing at all to
  // show is removed (it rendered nothing, so nothing is lost).
  for (const page of config.pages || []) {
    for (const section of [...(page.sections || [])]) {
      if (section.visible === false || section.type !== 'gallery' || !section.content) continue;
      const content = section.content as Record<string, unknown>;
      const rawItems = Array.isArray(content.items) ? [...content.items] : [];
      const objectItems = rawItems.filter((item) => item && typeof item === 'object') as Array<Record<string, unknown>>;
      let rendered = objectItems.filter((item) => text(item.image)).length;
      if (rendered >= 2) continue;
      if (rendered === 0) {
        const candidate = text(content.image);
        const candidateSource = candidate ? classifyImageSource(candidate) : null;
        const claim = `${text(content.imageAlt)} ${text(content.imageCaption)} ${text(content.imageBrief)}`;
        const promotable = Boolean(candidate && candidateSource
          && !isForeignAsset(candidate)
          && candidateSource.kind !== 'external' && candidateSource.kind !== 'inline'
          && !(candidateSource.kind === 'partner' && candidateSource.slug !== declaredPartner)
          && !(isStockPoolImage(candidate) && OWN_PEOPLE_CLAIM.test(claim)));
        if (promotable) {
          const promoted: Record<string, unknown> = { image: candidate };
          if (text(content.imageAlt)) promoted.imageAlt = text(content.imageAlt);
          if (text(content.imageCaption)) promoted.caption = text(content.imageCaption);
          content.items = [...rawItems, promoted];
          rendered = 1;
          record({
            code: 'gallery_without_images', page: page.slug, sectionId: section.id, placement: 'gallery',
            from: '', to: candidate, action: 'filled',
            reason: 'This gallery would have published as an empty grid — the renderer shows only gallery items, and the picture sat on the section instead. The section’s own picture was promoted into the gallery.',
          });
        }
      }
      if (rendered === 1) {
        const pad = pickOwn(page.slug);
        if (pad) {
          const current = Array.isArray(content.items) ? [...content.items] : [];
          content.items = [...current, { image: pad }];
          record({
            code: 'gallery_without_images', page: page.slug, sectionId: section.id, placement: 'gallery',
            from: '', to: pad, action: 'filled',
            reason: 'This gallery had a single picture. One of the site’s own pictures was added so the gallery publishes as a gallery, not a lone frame.',
          });
        }
      } else if (rendered === 0) {
        page.sections = (page.sections || []).filter((candidate) => candidate.id !== section.id);
        record({
          code: 'gallery_without_images', page: page.slug, sectionId: section.id, placement: 'gallery',
          from: '', to: '', action: 'cleared',
          reason: 'This gallery had no picture to show and the site has no own picture to fill it, so the empty section was removed — it rendered nothing, and a publish is never blocked over a picture.',
        });
      }
    }
  }

  // --- Broadly picture-less generated sites: when most counted pages
  // are bare (the defect the standing rule names), an empty picture
  // slot on a bare page is filled from the site's own pictures (or,
  // for a hero, the brand card). A deliberate text-first page or two
  // on an otherwise photographed site is an editorial choice — the
  // cure leaves it exactly as it is, just as the standing rule does.
  // A bare page with no picture slot at all is noted, not blocked —
  // no picture is invented for it.
  if (text(config.meta?.generatedBy)) {
    const counted = visiblePages.filter((page) => !TEXT_FIRST_PAGE.test(page.slug));
    const barePages = counted.filter((page) => !collectSiteImages(config).some((ref) => ref.page === page.slug));
    const broadlyBare = barePages.length > 0 && (counted.length - barePages.length) * 2 < counted.length;
    for (const page of broadlyBare ? barePages : []) {
      const heroSection = page.sections.find((section) => section.type === 'hero' && section.visible !== false);
      const slotSection = heroSection || page.sections.find((section) => section.visible !== false && section.content && ['rich_text', 'cta', 'image'].includes(section.type));
      if (slotSection && slotSection.content) {
        const to = ownPool()[0] || PLATFORM_BRAND_CARD;
        slotSection.content.image = to;
        record({
          code: 'premium_pages_without_images', page: page.slug, sectionId: slotSection.id,
          placement: slotSection.type === 'hero' ? 'hero' : 'image', from: '', to, action: 'filled',
          reason: 'This page had no photograph. Its picture slot was filled from the site’s own pictures (or the platform brand card) — a generated premium site is photographed throughout, and a publish is never blocked over a picture.',
        });
      } else {
        record({
          code: 'premium_pages_without_images', page: page.slug, placement: 'image', from: '', to: '', action: 'noted',
          reason: 'This page has no photograph and no picture slot to fill. It is logged for follow-up — a publish is never blocked over a picture, and no picture was invented for it.',
        });
      }
    }
  }

  // --- The same picture twice on one page: later placements are
  // substituted with another own picture, or dropped.
  const slotsByPage = new Map<string, ImageSlot[]>();
  for (const slot of collectImageSlots(config)) {
    if (!slot.page || slot.placement === 'share' || slot.placement === 'logo' || !slot.get()) continue;
    const list = slotsByPage.get(slot.page) || [];
    list.push(slot);
    slotsByPage.set(slot.page, list);
  }
  for (const [slug, pageSlots] of slotsByPage) {
    const seen = new Set<string>();
    for (const slot of pageSlots) {
      const key = keyOf(slot.get());
      if (!seen.has(key)) { seen.add(key); continue; }
      const from = slot.get();
      const to = pickOwn(slug);
      if (to && keyOf(to) !== key) {
        slot.set(to);
        seen.add(keyOf(to));
        record({
          code: 'duplicate_image_on_page', page: slug, sectionId: slot.sectionId, placement: slot.placement,
          from, to, action: 'substituted',
          reason: 'The same picture appeared more than once on this page. The repeated placement was substituted with another of the site’s own pictures.',
        });
      } else {
        slot.set('');
        record({
          code: 'duplicate_image_on_page', page: slug, sectionId: slot.sectionId, placement: slot.placement,
          from, to: '', action: 'cleared',
          reason: 'The same picture appeared more than once on this page and the site has no other own picture for this placement, so the repeat was dropped.',
        });
      }
    }
  }

  // --- The un-chosen scaffold palette, cured from the site's own
  // recorded design choice (the design direction the build was
  // generated under) — the palette that WAS chosen, restored through
  // the same mapping the design system itself applies. With no
  // recorded choice there is nothing honest to restore, and the
  // standing rule keeps its block.
  const branding = config.branding || ({} as TenantSiteConfig['branding']);
  const scaffoldHits = (Object.keys(SCAFFOLD_PALETTE) as Array<keyof typeof SCAFFOLD_PALETTE>)
    .filter((key) => backgroundValue(branding[key]) === SCAFFOLD_PALETTE[key]).length;
  const recordedDesign = config.meta?.designPreferences ?? (config.meta?.designDirection ? { template: config.meta.designDirection } : null);
  if (scaffoldHits >= 3 && config.meta?.brandingExplicit !== true && recordedDesign) {
    const choices = readWebsiteDesign(recordedDesign);
    const template = WEBSITE_TEMPLATES.find((entry) => entry.id === choices.template) || WEBSITE_TEMPLATES[0];
    const [primary, accent, background] = template.colors;
    config.branding = {
      ...branding, primaryColor: primary, secondaryColor: accent, accentColor: accent,
      backgroundColor: background, textColor: '#17251c',
    };
    config.meta = { ...(config.meta || {}), brandingExplicit: true };
    record({
      code: 'branding_default_palette', placement: 'branding',
      from: SCAFFOLD_PALETTE.primaryColor, to: primary, action: 'substituted',
      reason: `The site was still wearing the generic starter palette nobody chose. The palette of its recorded design choice (“${template.name}”) was restored and the choice recorded — the same mapping the design system applies when a design is picked.`,
    });
  }

  // --- A declared headshot/portrait in a wide editorial frame gets
  // the designed portrait treatment declared for its frame (the
  // imageFit marker the rebuilt sites carry and the dimension rules
  // already honor), instead of a block.
  for (const ref of collectSiteImages(config)) {
    if (!['hero', 'backdrop', 'split', 'image', 'gallery', 'cta'].includes(ref.placement)) continue;
    const declared = `${ref.brief || ''} ${ref.alt || ''}`;
    if (!/\b(?:headshot|portrait|selfie)\b/i.test(declared)) continue;
    const section = (config.pages || []).find((page) => page.slug === ref.page)?.sections.find((candidate) => candidate.id === ref.sectionId);
    if (!section || !section.settings) continue;
    if (typeof section.settings.imageFit === 'string' && text(section.settings.imageFit) !== '') continue;
    section.settings = { ...section.settings, imageFit: 'cover' };
    record({
      code: 'headshot_in_editorial_frame', page: ref.page, sectionId: ref.sectionId, placement: ref.placement,
      from: ref.url, to: ref.url, action: 'filled',
      reason: 'A headshot/portrait photo sits in a wide editorial frame. The designed portrait treatment (imageFit) was declared for the frame — the same treatment the platform’s rebuilt sites carry — instead of blocking the publish over the picture.',
    });
  }

  // The cure is part of the site's own record: the same ledger the
  // asset engine writes, capped the same way.
  const logged = corrections.filter((entry) => entry.action !== 'noted');
  if (logged.length) {
    const prior = Array.isArray(config.meta?.pictureSubstitutions) ? config.meta.pictureSubstitutions as unknown[] : [];
    config.meta = { ...(config.meta || {}), pictureSubstitutions: [...prior, ...logged].slice(-100) };
  }
  return corrections;
}

export type PublishQaResult = SiteValidationResult & {
  /** Every auto-correction the gate applied (or noted) on the way to
   * the verdict — the record of cures, never a list of blocks. */
  corrections: PublishCorrection[];
  /** The corrected config the verdict judges. When publishing, this
   * is the config that gets saved and published. */
  config: TenantSiteConfig;
};

/**
 * The full publish gate: picture cure first (detect → fix → log),
 * then structural validation + publish quality + rendered-size
 * sanity over the corrected build, as one verdict in the shape the
 * builder already returns. Used by the publish route and the editor's
 * QA endpoint so what the user sees in the editor is exactly what
 * publish will do — cures included.
 */
export async function runPublishQa(
  config: TenantSiteConfig,
  context: PublishQaContext = {},
  options: { probeDimensions?: boolean } = {},
): Promise<PublishQaResult> {
  const working = structuredClone(config);
  const corrections = curePublishPictures(working, context);
  const base = validateSiteConfig(working, { forPublication: true });
  const quality = validatePublishQuality(working, context);
  // Asset-engine provenance (builder asset engine, Dec 25, 2026): sites
  // the engine built carry its record in meta.assetEngine, and for those
  // sites the gate additionally verifies the build's design provenance —
  // the brand kit still in force and a library layout on every section.
  // These are design-provenance rules, not picture rules; they judge the
  // corrected build and keep their named verdict. Sites without the
  // record are untouched by them.
  const engine: SiteValidationIssue[] = validateAssetEngineProvenance(working)
    .map((issue) => ({ severity: 'error', code: issue.code, page: issue.page, sectionId: issue.sectionId, message: issue.message }));
  const dimensions = options.probeDimensions === false ? [] : await validatePublishDimensions(working);
  const errors: SiteValidationIssue[] = [];
  for (const issue of [...base.errors, ...quality, ...dimensions]) {
    if (PICTURE_RULE_CODES.has(issue.code)) {
      // The cure runs before QA; a picture issue that still surfaces
      // here could not be auto-corrected, and a publish is never
      // blocked over a picture — it is converted to a noted
      // correction, on the record, and the publish proceeds.
      corrections.push({
        code: issue.code, page: issue.page, sectionId: issue.sectionId, placement: 'image',
        from: '', to: '', action: 'noted',
        reason: `Publish QA still names this picture issue after auto-correction: ${issue.message} It is logged here for follow-up instead of blocking the publish — a publish is never blocked over a picture (owner correction, Dec 25, 2026).`,
        at: new Date().toISOString(),
      });
      continue;
    }
    errors.push(issue);
  }
  errors.push(...engine);
  return {
    valid: errors.length === 0,
    errors,
    warnings: base.warnings,
    pageCount: base.pageCount,
    sectionCount: base.sectionCount,
    corrections,
    config: working,
  };
}
