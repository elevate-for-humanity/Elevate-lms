import type { TenantSiteConfig, TenantSiteSection } from '@/lib/tenant/site-types';
import { classifyImageSource, type PublishQaContext } from '@/lib/website-builder/publish-qa';
import { PLATFORM_BRAND_CARD, PLATFORM_LIBRARY } from './platform-library';
import { briefTerms, presentsOwnPeople, type PictureSubstitution } from './picture-pipeline';
import { assetEngineRecord } from './gate';

/**
 * The picture cure — substitution, never a block (owner correction,
 * Dec 25, 2026: "Don't block pictures, I didn't want that. Just leaked
 * pictures.").
 *
 * The platform never refuses a save or a publish over a picture. When
 * a wrong or leaked picture is detected in a build — a photo uploaded
 * to a different website, another business's partner photography, the
 * old shared hero pool, named platform people, or (on engine-built
 * sites) a library/licensed/generated picture with no provenance in
 * the site's ledger — the cure runs here, in place, before any QA:
 *
 *   - a photographic slot is substituted with the right owned picture:
 *     the platform-library photograph its own brief calls for, or,
 *     when none fits, the platform's own brand card — a picture that
 *     is always available, presents no one, and claims nothing about
 *     the business;
 *   - a people-presenting slot (a team portrait, an About picture) is
 *     cleared, never substituted with a stranger: the slot stays
 *     empty until the business uploads its own real photo;
 *   - every cure is logged — appended to the site's asset ledger and
 *     to meta.pictureSubstitutions on the saved config, and returned
 *     to the caller.
 *
 * QA then judges the corrected build. A picture can still fail QA for
 * the standing non-ownership reasons (a hotlink the owner pasted, a
 * duplicate), but a leaked picture never reaches QA: it has already
 * been cured.
 */

export type { PictureSubstitution };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function itemsOf(section: TenantSiteSection): Array<Record<string, unknown>> {
  return Array.isArray(section.content?.items)
    ? section.content.items.filter((item) => item && typeof item === 'object') as Array<Record<string, unknown>>
    : [];
}

type Slot = {
  page?: string;
  sectionId?: string;
  placement: string;
  brief?: string;
  get: () => string;
  set: (url: string) => void;
};

function collectSlots(config: TenantSiteConfig): Slot[] {
  const slots: Slot[] = [];
  const push = (slot: Slot) => { if (slot.get()) slots.push(slot); };

  push({ placement: 'logo', get: () => text(config.branding?.logoImage), set: (url) => { if (config.branding) config.branding.logoImage = url; } });
  push({ placement: 'share', get: () => text(config.homepage?.heroImage), set: (url) => { if (config.homepage) config.homepage.heroImage = url; } });
  for (const product of config.products || []) {
    push({ placement: 'product', get: () => text(product.image), set: (url) => { product.image = url; } });
  }
  for (const program of config.programs || []) {
    push({ placement: 'program', get: () => text(program.image), set: (url) => { program.image = url; } });
  }
  for (const page of config.pages || []) {
    for (const section of page.sections || []) {
      if (section.visible === false) continue;
      const at = { page: page.slug, sectionId: section.id };
      const brief = text(section.content?.imageBrief);
      if (section.type === 'hero') {
        push({ ...at, placement: 'hero', brief, get: () => text(section.content?.image), set: (url) => { section.content.image = url; } });
        push({ ...at, placement: 'backdrop', brief, get: () => text(section.content?.backdropImage), set: (url) => { section.content.backdropImage = url; } });
      } else if (section.type === 'rich_text' || section.type === 'cta' || section.type === 'image') {
        const placement = section.type === 'rich_text' ? 'split' : section.type === 'cta' ? 'background' : 'image';
        push({ ...at, placement, brief, get: () => text(section.content?.image), set: (url) => { section.content.image = url; } });
      } else if (section.type === 'gallery' || section.type === 'team') {
        for (const item of itemsOf(section)) {
          push({
            ...at, placement: section.type, brief: brief || text(item.title) || text(item.name),
            get: () => text(item.image), set: (url) => { item.image = url; },
          });
        }
      } else if (section.type === 'features' || section.type === 'services' || section.type === 'pricing' || section.type === 'products') {
        for (const item of itemsOf(section)) {
          push({
            ...at, placement: 'card', brief,
            get: () => text(item.image), set: (url) => { item.image = url; },
          });
        }
      }
    }
  }
  return slots;
}

const NON_LIBRARY_PREFIXES = ['/images/partners/', '/images/team/', '/images/testimonials/', '/images/people/', '/images/heroes/'];

/**
 * Detect the wrong/leaked classes and cure them in place. Returns the
 * substitutions performed (also logged onto the config). Clean
 * pictures are never touched.
 */
export function correctLeakedPictures(
  config: TenantSiteConfig,
  context: PublishQaContext = {},
): { substitutions: PictureSubstitution[] } {
  const substitutions: PictureSubstitution[] = [];
  const record = assetEngineRecord(config);
  const declaredPartner = text(config.meta?.partnerSlug).toLowerCase();
  const ledgerUrls = new Set((record?.assetLedger || []).map((entry) => entry.url.split('?')[0].split('#')[0]));
  const at = new Date().toISOString();

  const slots = collectSlots(config);
  const usedOnPage = new Map<string, Set<string>>();
  const noteUsed = (page: string | undefined, url: string) => {
    if (!page) return;
    if (!usedOnPage.has(page)) usedOnPage.set(page, new Set());
    usedOnPage.get(page)!.add(url.split('?')[0].split('#')[0]);
  };
  const isUsed = (page: string | undefined, url: string) => Boolean(page && usedOnPage.get(page)?.has(url));

  const wrongReason = (slot: Slot, url: string): string | null => {
    const source = classifyImageSource(url);
    if (source.kind === 'site-asset') {
      const wrongSite = Boolean(context.websiteId) && source.websiteId !== context.websiteId;
      const wrongOwner = Boolean(context.ownerUserId) && source.userId !== context.ownerUserId;
      if (wrongSite || wrongOwner) return 'This picture was uploaded to a different website — a leaked picture, cured by substitution.';
    }
    if (source.kind === 'partner' && source.slug !== declaredPartner) {
      return `This picture belongs to a different business (the “${source.slug}” partner library) — a leaked picture, cured by substitution.`;
    }
    if (url.includes('/images/heroes/')) {
      return 'This picture came from the old shared hero pool — a leaked picture, cured by substitution.';
    }
    const nonLibrary = NON_LIBRARY_PREFIXES.find((prefix) => url.includes(prefix));
    if (nonLibrary) {
      return 'This picture came from a directory that is not library material for a tenant build (another business’s photography or named platform people) — a leaked picture, cured by substitution.';
    }
    if (record) {
      const isPlatformLibrary = url.includes('/images/');
      const isGenerated = url.endsWith('.svg') && url.includes('website-assets/');
      if ((isPlatformLibrary || isGenerated) && !ledgerUrls.has(url.split('?')[0].split('#')[0])) {
        return 'This picture has no entry in the site’s asset ledger, so its source and owner are unproven — cured by substitution with a recorded picture.';
      }
    }
    return null;
  };

  // First pass: register the pictures that stay, so substitutions never
  // duplicate a picture already on the page.
  const verdicts = slots.map((slot) => ({ slot, url: slot.get(), reason: wrongReason(slot, slot.get()) }));
  for (const { slot, url, reason } of verdicts) if (!reason) noteUsed(slot.page, url);

  const homeHero = verdicts.find((entry) => entry.slot.placement === 'hero' && entry.slot.page === '/' && !entry.reason);

  for (const { slot, url, reason } of verdicts) {
    if (!reason) continue;
    const peopleSlot = slot.placement === 'team' || presentsOwnPeople(slot.brief || '', slot.placement, slot.page || '');
    if (peopleSlot) {
      slot.set('');
      substitutions.push({
        page: slot.page, sectionId: slot.sectionId, placement: slot.placement,
        from: url, to: '', action: 'cleared', reason: `${reason} A person’s picture is never substituted with a stranger — the slot stays empty until the business uploads its own real photo.`, at,
      });
      continue;
    }
    let replacement = '';
    let replacementSource: 'platform-library' | 'brand-card' = 'brand-card';
    if (slot.placement === 'share' && homeHero) {
      replacement = homeHero.url;
      replacementSource = 'platform-library';
    } else if (slot.brief) {
      const terms = briefTerms(slot.brief);
      const match = PLATFORM_LIBRARY
        .filter((entry) => !entry.people)
        .map((entry) => ({ entry, shared: terms.filter((term) => entry.tags.includes(term)) }))
        .filter((entry) => entry.shared.length >= 2 && !isUsed(slot.page, entry.entry.path))
        .sort((a, b) => b.shared.length - a.shared.length || a.entry.path.localeCompare(b.entry.path))[0];
      if (match) {
        replacement = match.entry.path;
        replacementSource = 'platform-library';
      }
    }
    if (!replacement) replacement = PLATFORM_BRAND_CARD;
    slot.set(replacement);
    noteUsed(slot.page, replacement);
    substitutions.push({
      page: slot.page, sectionId: slot.sectionId, placement: slot.placement,
      from: url, to: replacement, action: 'substituted', reason, at,
    });
    if (record) {
      record.assetLedger.push({
        url: replacement, page: slot.page, sectionId: slot.sectionId, placement: slot.placement,
        source: 'platform-library', owner: 'platform', brief: slot.brief,
      });
      ledgerUrls.add(replacement);
    }
  }

  if (substitutions.length) {
    if (record) record.substitutions = [...(record.substitutions || []), ...substitutions];
    const prior = Array.isArray(config.meta?.pictureSubstitutions) ? config.meta.pictureSubstitutions as PictureSubstitution[] : [];
    config.meta = { ...(config.meta || {}), pictureSubstitutions: [...prior, ...substitutions].slice(-100) };
  }
  return { substitutions };
}
