import { validateFooterPresentationFields } from './footer-presentation';
import { validateFooterContactFields } from './footer-contact';
import type { TenantSiteConfig, TenantSitePage, TenantSiteSection } from '@/lib/tenant/site-types';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';

export type SiteValidationIssue = {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  page?: string;
  sectionId?: string;
};

export type SiteValidationResult = {
  valid: boolean;
  errors: SiteValidationIssue[];
  warnings: SiteValidationIssue[];
  pageCount: number;
  sectionCount: number;
};

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function isMediaAsset(value: string) {
  const clean = value.split('?')[0].split('#')[0].toLowerCase();
  return /\.(?:avif|gif|jpe?g|png|svg|webp|mp4|m4v|mov|webm|ogg|mp3|wav|pdf)$/i.test(clean)
    || /^\/(?:images|videos|audio|uploads|storage|assets|media)\//i.test(clean)
    || /^data:/i.test(value)
    || /^blob:/i.test(value);
}

function inspectHref(value: unknown, knownPaths: Set<string>, issues: SiteValidationIssue[], page: TenantSitePage, section?: TenantSiteSection) {
  const href = text(value);
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
  if (isMediaAsset(href)) return;
  if (/^https?:\/\//i.test(href)) {
    try { new URL(href); } catch {
      issues.push({ severity: 'error', code: 'invalid_external_link', message: `Invalid external link: ${href}`, page: page.slug, sectionId: section?.id });
    }
    return;
  }
  if (!href.startsWith('/')) {
    issues.push({ severity: 'error', code: 'invalid_internal_link', message: `Internal link must begin with “/”: ${href}`, page: page.slug, sectionId: section?.id });
    return;
  }
  const normalized = normalizePageSlug(href.split('?')[0].split('#')[0]);
  if (!knownPaths.has(normalized)) {
    issues.push({ severity: 'error', code: 'broken_internal_link', message: `Internal link points to a page that does not exist: ${href}`, page: page.slug, sectionId: section?.id });
  }
}

function scanObjectForLinks(value: unknown, knownPaths: Set<string>, issues: SiteValidationIssue[], page: TenantSitePage, section: TenantSiteSection) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) scanObjectForLinks(item, knownPaths, issues, page, section);
    return;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (/href$|url$|link$/i.test(key) && typeof item === 'string') inspectHref(item, knownPaths, issues, page, section);
    else if (item && typeof item === 'object') scanObjectForLinks(item, knownPaths, issues, page, section);
  }
}

function scanImages(value: unknown, issues: SiteValidationIssue[], page: TenantSitePage, section: TenantSiteSection) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) scanImages(item, issues, page, section);
    return;
  }
  const obj = value as Record<string, unknown>;
  if (text(obj.image) && !text(obj.imageAlt) && !text(obj.alt)) {
    issues.push({ severity: 'warning', code: 'missing_image_alt', message: 'Image is missing accessibility alt text.', page: page.slug, sectionId: section.id });
  }
  for (const item of Object.values(obj)) if (item && typeof item === 'object') scanImages(item, issues, page, section);
}

function flattenStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => flattenStrings(item, out));
  else if (value && typeof value === 'object') Object.values(value as Record<string, unknown>).forEach((item) => flattenStrings(item, out));
  return out;
}

function looksLikeConsumerWellnessStore(config: TenantSiteConfig): boolean {
  const meta = config.meta && typeof config.meta === 'object' ? config.meta as Record<string, unknown> : {};
  const siteKind = text(meta.siteKind).toLowerCase();
  const corpus = flattenStrings([config.branding, config.seo, config.products, config.pages]).join(' ').toLowerCase();
  return siteKind === 'standalone_store' || /\b(cosmetic|skin care|skincare|hair care|body care|wellness oil|soap|beauty)\b/.test(corpus);
}

function scanWellnessClaims(config: TenantSiteConfig, issues: SiteValidationIssue[]) {
  if (!looksLikeConsumerWellnessStore(config)) return;
  const treatmentVerb = /\b(cure|cures|cured|treat|treats|treated|heal|heals|healed|prevent|prevents|diagnose|diagnoses|eliminate|eliminates)\b/i;
  const condition = /\b(eczema|psoriasis|acne|infection|yeast infection|disease|arthritis|diabetes|cancer|depression|anxiety|inflammation|pain)\b/i;
  for (const page of config.pages || []) {
    for (const section of page.sections) {
      for (const phrase of flattenStrings(section.content)) {
        const compact = phrase.replace(/\s+/g, ' ').trim();
        if (!compact) continue;
        if ((treatmentVerb.test(compact) && condition.test(compact)) || /\bperfect for (?:those with )?(eczema|psoriasis|acne|infection)\b/i.test(compact)) {
          issues.push({
            severity: 'error',
            code: 'unsupported_health_treatment_claim',
            message: 'Consumer wellness/cosmetic content contains a treatment-style medical claim. Remove it or provide a separately reviewed, legally supported regulated-product claim before publishing.',
            page: page.slug,
            sectionId: section.id,
          });
          break;
        }
      }
    }
  }
}

function scanProductDestinations(config: TenantSiteConfig, issues: SiteValidationIssue[]) {
  for (const page of config.pages || []) {
    for (const section of page.sections) {
      if (section.type !== 'products') continue;
      const items = Array.isArray(section.content?.items) ? section.content.items : [];
      items.forEach((raw, index) => {
        if (!raw || typeof raw !== 'object') return;
        const item = raw as Record<string, unknown>;
        const href = text(item.href);
        const offerId = text(item.offerId || item.offer_id);
        const checkoutUrl = text(item.checkoutUrl || item.checkout_url);
        const normalizedHref = href ? normalizePageSlug(href.split('?')[0].split('#')[0]) : '';
        if ((!href && !offerId && !checkoutUrl) || (normalizedHref === page.slug && !offerId && !checkoutUrl)) {
          issues.push({
            severity: 'error',
            code: 'product_without_purchase_destination',
            message: `Product ${index + 1} has no real product or checkout destination; it cannot link back to the same Shop page.`,
            page: page.slug,
            sectionId: section.id,
          });
        }
      });
    }
  }
}

function scanPublishedClaims(config: TenantSiteConfig, issues: SiteValidationIssue[]) {
  const claims = new Map((config.claims || []).map((claim) => [claim.key, claim]));
  const normalizedValue = (value: unknown) => typeof value === 'string'
    ? value.trim().replace(/\s+/g, ' ').toLowerCase()
    : JSON.stringify(value);
  const requireEvidence = (key: string, present: boolean, displayedValue?: unknown, page?: TenantSitePage, section?: TenantSiteSection) => {
    if (!present) return;
    const claim = claims.get(key);
    if (!claim || claim.status !== 'verified' || !text(claim.source) || !text(claim.verifiedAt)) {
      issues.push({
        severity: 'error',
        code: 'unverified_public_claim',
        message: `Public claim “${key}” requires a source and verification timestamp before publishing.`,
        page: page?.slug,
        sectionId: section?.id,
      });
    } else if (displayedValue !== undefined && normalizedValue(displayedValue) !== normalizedValue(claim.value)) {
      issues.push({
        severity: 'error',
        code: 'public_claim_value_mismatch',
        message: `Displayed value for “${key}” does not match the verified evidence record.`,
        page: page?.slug,
        sectionId: section?.id,
      });
    }
  };

  requireEvidence('student_count', config.stats?.students !== undefined, config.stats?.students);
  requireEvidence('completion_rate', Boolean(text(config.stats?.completionRate)), config.stats?.completionRate);
  requireEvidence('employer_count', config.stats?.employers !== undefined, config.stats?.employers);
  requireEvidence('rating', Boolean(text(config.stats?.rating)), config.stats?.rating);
  requireEvidence('testimonial', Boolean(config.testimonial?.quote || config.testimonial?.author), config.testimonial?.quote);

  for (const page of config.pages || []) {
    for (const section of page.sections) {
      if (section.type !== 'stats' && section.type !== 'testimonial' && section.type !== 'pricing') continue;
      const sectionKey = text(section.content.claimKey);
      const items = Array.isArray(section.content.items) ? section.content.items : [];
      const sectionValue = section.type === 'testimonial' ? section.content.quote : section.content.value;
      if (sectionKey) requireEvidence(sectionKey, true, sectionValue, page, section);
      else if (items.length === 0) requireEvidence(`${section.type}:${section.id}`, true, sectionValue, page, section);
      for (const [index, item] of items.entries()) {
        const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        const itemKey = text(record.claimKey);
        const displayed = section.type === 'pricing' ? record.price : section.type === 'testimonial' ? record.quote : record.value;
        requireEvidence(itemKey || `${section.type}:${section.id}:${index}`, true, displayed, page, section);
      }
    }
  }
}

export function validateHeroBackdropFields(input: unknown): SiteValidationIssue[] {
  const candidate = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const issues: SiteValidationIssue[] = [];
  // Inspect supplied backdrop fields before normalization can drop malformed objects.
  for (const page of Array.isArray(candidate.pages) ? candidate.pages : []) {
    if (!page || typeof page !== 'object') continue;
    for (const section of Array.isArray(page.sections) ? page.sections : []) {
      if (!section || typeof section !== 'object') continue;
      if (section.type === 'hero') {
        const image = text(section.content?.backdropImage);
        let safeImage = !image || (image.startsWith('/') && !image.startsWith('//'));
        if (image && !safeImage) { try { const url = new URL(image); safeImage = url.protocol === 'https:' && !url.username && !url.password; } catch { safeImage = false; } }
        if ((section.content?.backdropImage !== undefined && typeof section.content?.backdropImage !== 'string') || (image && (!safeImage || [...image].some(character => character.charCodeAt(0) <= 32 || character === '\\')))) issues.push({ severity: 'error', code: 'invalid_hero_backdrop', message: 'Hero backdrop must be a local path or HTTPS image URL without credentials.', page: page.slug, sectionId: section.id });
        const opacity = section.settings?.backdropOpacity;
        if (opacity !== undefined && (typeof opacity !== 'number' || !Number.isFinite(opacity) || opacity < 0 || opacity > 100)) issues.push({ severity: 'error', code: 'invalid_hero_backdrop_opacity', message: 'Hero backdrop opacity must be between 0 and 100.', page: page.slug, sectionId: section.id });
        const position = section.settings?.backdropPosition;
        if (position !== undefined && (typeof position !== 'string' || !['full', 'left', 'right'].includes(position))) issues.push({ severity: 'error', code: 'invalid_hero_backdrop_position', message: 'Choose full, left or right backdrop placement.', page: page.slug, sectionId: section.id });
      }
    }
  }

  return issues;
}

/** Require complete generated compositions while allowing existing drafts to be edited. */
function scanPremiumComposition(config: TenantSiteConfig, issues: SiteValidationIssue[]) {
  const pages = (config.pages || []).filter(page => page.showInNavigation !== false);
  const landing = config.meta?.siteStructure === 'landing';
  if (!landing && pages.length < 3) issues.push({ severity: 'error', code: 'premium_incomplete_site', message: 'Complete the website’s interior pages.' });
  const home = pages.find(page => page.slug === '/');
  const visible = (page: TenantSitePage) => page.sections.filter(section => section.visible !== false);
  if (home && visible(home).length < 5) issues.push({ severity: 'error', code: 'premium_incomplete_home', message: 'The homepage needs a complete story, services and next steps, not only a hero.', page: '/' });
  const compositions = new Set(home ? visible(home).map(section => ['services', 'features', 'team', 'pricing'].includes(section.type) ? 'cards' : section.type === 'rich_text' && section.settings?.layout === 'split' ? 'editorial' : section.type) : []);
  if (compositions.size < 3) issues.push({ severity: 'error', code: 'premium_repetitive_layout', message: 'Use distinct hero, editorial, service or next-step compositions.', page: '/' });
  for (const page of pages) {
    const sections = visible(page);
    if (sections.length < 3 || !sections.some(section => section.type === 'hero')) issues.push({ severity: 'error', code: 'premium_incomplete_page', message: 'Each page needs a hero, substantive content and a next step.', page: page.slug });
  }
}

/** Publishing additionally requires resolved, properly scoped imagery. */
function scanPremiumPublication(config: TenantSiteConfig, issues: SiteValidationIssue[]) {
  scanPremiumComposition(config, issues);
  const pages = (config.pages || []).filter(page => page.showInNavigation !== false);
  const home = pages.find(page => page.slug === '/');
  const visible = (page: TenantSitePage) => page.sections.filter(section => section.visible !== false);
  const homeImage = home && visible(home).some(section => text(section.content.image) || (Array.isArray(section.content.items) && section.content.items.some(item => item && typeof item === 'object' && text((item as Record<string, unknown>).image))));
  if (!homeImage) issues.push({ severity: 'error', code: 'premium_missing_image', message: 'Add an approved, resolved homepage image before publishing.', page: '/' });
  for (const page of pages) {
    const sections = visible(page);
    for (const section of sections) {
      if (text(section.content.imageBrief) && !text(section.content.image)) issues.push({ severity: 'error', code: 'premium_unresolved_image', message: 'Resolve the approved image for this section before publishing.', page: page.slug, sectionId: section.id });
      const sectionImages = [text(section.content.image), text(section.content.backdropImage), ...(Array.isArray(section.content.items) ? section.content.items.map(item => item && typeof item === 'object' ? text((item as Record<string, unknown>).image) : '') : [])];
      // A site that IS the partner (declared in meta.partnerSlug -- e.g. the
      // Prestige Elevation Hub publishing its own partner-library photos)
      // publishes its own imagery; every other partner's photos are blocked.
      const declaredPartner = text(config.meta?.partnerSlug).toLowerCase();
      const foreignPartnerImage = sectionImages.some(url => {
        const partner = url.match(/\/images\/partners\/([^/]+)(?:\/|$)/);
        return partner ? partner[1].toLowerCase() !== declaredPartner : url.includes('/images/partners/');
      });
      if (foreignPartnerImage) issues.push({ severity: 'error', code: 'cross_tenant_partner_image', message: 'Partner photos belong to that partner\u2019s own pages and cannot be published on this site. Use this site\u2019s own approved images.', page: page.slug, sectionId: section.id });
    }
  }
}

export function validateSiteConfig(input: TenantSiteConfig, options: { forPublication?: boolean; forGeneration?: boolean } = {}): SiteValidationResult {
  const issues = [...validateHeroBackdropFields(input), ...validateFooterContactFields(input), ...validateFooterPresentationFields(input)];
  if (issues.length) return { valid: false, errors: issues, warnings: [], pageCount: Array.isArray(input.pages) ? input.pages.length : 0, sectionCount: 0 };
  const config = ensureComposableSiteConfig(input);

  const pages = config.pages || [];
  const knownPaths = new Set(pages.map((page) => page.slug));

  if (!pages.length) issues.push({ severity: 'error', code: 'no_pages', message: 'Website has no pages.' });
  if (!knownPaths.has('/')) issues.push({ severity: 'error', code: 'missing_home', message: 'Website requires a home page at “/”.' });
  if (!text(config.branding.logoText)) issues.push({ severity: 'error', code: 'missing_site_identity', message: 'Website name/logo text is required.' });
  if (!text(config.seo?.title)) issues.push({ severity: 'warning', code: 'missing_site_seo_title', message: 'Site SEO title is missing.' });
  if (!text(config.seo?.description)) issues.push({ severity: 'warning', code: 'missing_site_seo_description', message: 'Site SEO description is missing.' });

  const seen = new Set<string>();
  let sectionCount = 0;
  for (const page of pages) {
    if (seen.has(page.slug)) issues.push({ severity: 'error', code: 'duplicate_page_slug', message: `Duplicate page path: ${page.slug}`, page: page.slug });
    seen.add(page.slug);
    if (!text(page.title)) issues.push({ severity: 'error', code: 'missing_page_title', message: 'Page title is required.', page: page.slug });
    if (!page.sections.length) issues.push({ severity: 'warning', code: 'empty_page', message: 'Page has no visible content sections.', page: page.slug });
    if (!text(page.seo?.title)) issues.push({ severity: 'warning', code: 'missing_page_seo_title', message: 'Page SEO title is missing.', page: page.slug });
    if (!text(page.seo?.description)) issues.push({ severity: 'warning', code: 'missing_page_seo_description', message: 'Page SEO description is missing.', page: page.slug });

    if (page.slug === '/contact' && !page.sections.some((section) => section.type === 'contact_form')) {
      issues.push({ severity: 'warning', code: 'contact_page_without_form', message: 'Contact page does not contain a contact form.', page: page.slug });
    }

    for (const section of page.sections) {
      sectionCount += 1;
      if (!section.id) issues.push({ severity: 'error', code: 'missing_section_id', message: 'Section is missing its stable ID.', page: page.slug });
      scanObjectForLinks(section.content, knownPaths, issues, page, section);
      scanImages(section.content, issues, page, section);
      if (section.type === 'hero' && !text(section.content.title)) issues.push({ severity: 'warning', code: 'hero_without_heading', message: 'Hero section has no heading.', page: page.slug, sectionId: section.id });
      if (section.type === 'video' && !text(section.content.url)) issues.push({ severity: 'error', code: 'video_without_url', message: 'Video section has no video URL.', page: page.slug, sectionId: section.id });
      if (section.type === 'booking' && !text(section.content.url) && !text(section.content.bookingUrl)) issues.push({ severity: 'error', code: 'booking_without_url', message: 'Booking section has no booking destination.', page: page.slug, sectionId: section.id });
    }
  }

  for (const nav of config.navigation || []) inspectHref(nav.href, knownPaths, issues, pages.find((page) => page.slug === nav.href) || pages[0] || { id: 'site', slug: '/', title: 'Site', sections: [] });

  for (const groups of [config.navigationGroups, config.footer.linkGroups]) {
    if (groups === undefined) continue;
    if (!Array.isArray(groups) || groups.length > 8) { issues.push({ severity: 'error', code: 'invalid_link_groups', message: 'Use at most eight navigation or footer groups.' }); continue; }
    for (const group of groups) {
      if (!group || typeof group.label !== 'string' || !group.label.trim() || group.label.length > 100 || !Array.isArray(group.pageIds) || !group.pageIds.length || group.pageIds.some(id => typeof id !== 'string' || !pages.some(page => page.id === id))) {
        issues.push({ severity: 'error', code: 'invalid_link_group', message: 'Each link group needs a label and saved page IDs from this website.' });
      }
    }
  }

  scanWellnessClaims(config, issues);
  scanProductDestinations(config, issues);
  scanPublishedClaims(config, issues);
  if (options.forPublication && config.meta?.designQuality === 'premium') scanPremiumPublication(config, issues);
  else if (options.forGeneration) scanPremiumComposition(config, issues);

  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  return { valid: errors.length === 0, errors, warnings, pageCount: pages.length, sectionCount };
}

