import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import type { TenantSiteConfig, TenantSitePage, TenantSiteSection } from '@/lib/tenant/site-types';
import { validateSiteConfig, type SiteValidationIssue, type SiteValidationResult } from '@/lib/tenant/site-validation';
import { validateAssetEngineProvenance } from '@/lib/website-builder/asset-engine/gate';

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
  const OWN_PEOPLE_CLAIM = /\bour\b[^.!?]{0,40}\b(?:students?|graduates?|apprentices?|team|staff|instructors?|trainers?|barbers?|stylists?|estheticians?|nurses?|chefs?|mechanics?|technicians?|crew|members?)\b|\bmeet (?:our|the)\b|\bstudents? (?:at|of)\b/i;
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
      if (rendered < 2) {
        issues.push({
          severity: 'error', code: 'gallery_without_images', page: page.slug, sectionId: section.id,
          message: 'This gallery would publish as an empty grid. Give it at least two photos, or remove the gallery section.',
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
 * The full publish gate: structural validation + publish quality +
 * rendered-size sanity, as one verdict in the shape the builder already
 * returns. Used by the publish route and the editor's QA endpoint so what
 * the user sees in the editor is exactly what publish will enforce.
 */
export async function runPublishQa(
  config: TenantSiteConfig,
  context: PublishQaContext = {},
  options: { probeDimensions?: boolean } = {},
): Promise<SiteValidationResult> {
  const base = validateSiteConfig(config, { forPublication: true });
  const quality = validatePublishQuality(config, context);
  // Asset-engine provenance (builder asset engine, Dec 25, 2026): sites
  // the engine built carry its record in meta.assetEngine, and for those
  // sites the gate additionally verifies the build's design provenance —
  // the brand kit still in force and a library layout on every section.
  // Pictures are NOT gated here (owner correction, Dec 25, 2026: never
  // block over a picture): a wrong or leaked picture is cured by
  // substitution, logged, in the save/publish path before QA runs
  // (asset-engine/correction.ts). Sites without the record are untouched
  // by these rules.
  const engine: SiteValidationIssue[] = validateAssetEngineProvenance(config)
    .map((issue) => ({ severity: 'error', code: issue.code, page: issue.page, sectionId: issue.sectionId, message: issue.message }));
  const dimensions = options.probeDimensions === false ? [] : await validatePublishDimensions(config);
  const errors = [...base.errors, ...quality, ...engine, ...dimensions];
  return {
    valid: errors.length === 0,
    errors,
    warnings: base.warnings,
    pageCount: base.pageCount,
    sectionCount: base.sectionCount,
  };
}
