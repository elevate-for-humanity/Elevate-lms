import type { TenantSiteConfig, TenantSitePage, TenantSiteSection } from '@/lib/tenant/site-types';

/**
 * The builder's layout library — the designed compositions generation
 * composes from, instead of improvising structure per site.
 *
 * Until now the generator model was handed a list of section types and a
 * prompt asking it to "vary hero composition" — and produced one repeated
 * scaffold with arbitrary settings, because nothing in the system owned
 * the design decisions. This library owns them. Every layout below maps
 * to settings the public renderer (PublicTenantComposableSite) and the
 * premium stylesheet actually honor — hero `layout` (split / cover /
 * editorial, each a real composition in website-designs.css), editorial
 * split side, card `variant` (the one saturated band), numbered markers,
 * backdrop treatment, portrait frames — so a layout choice is a rendered
 * fact, never a label.
 *
 * Elizabeth's design rules are baked into the library itself: light
 * premium canvas, brand colors at full strength, no check marks, no
 * colored-background blocks (the single `band` card variant is the one
 * deliberate brand-tinted moment the premium stylesheet defines), no
 * badge/checklist clutter, no redundant stacked sections (a page
 * template never repeats a composition back to back).
 */

export type SectionLayout = {
  id: string;
  name: string;
  /** Section types this layout can dress. */
  sectionTypes: string[];
  /** Renderer-honored settings merged into the section. */
  settings: Record<string, unknown>;
  /** The picture this composition expects, when it expects one. */
  image?: {
    placement: 'hero' | 'backdrop' | 'split' | 'card' | 'gallery' | 'background' | 'wide';
    orientation?: 'landscape' | 'portrait' | 'any';
    /** Decorative treatments (backdrops, CTA backgrounds) may be filled
     * by generated graphics; photographic slots may not. */
    decorative?: boolean;
  };
};

export const SECTION_LAYOUTS: SectionLayout[] = [
  // — Heroes: five distinct compositions, not one scaffold. —
  { id: 'hero-split', name: 'Split hero', sectionTypes: ['hero'], settings: { layout: 'split', align: 'left' }, image: { placement: 'hero', orientation: 'landscape' } },
  { id: 'hero-cover', name: 'Cover hero', sectionTypes: ['hero'], settings: { layout: 'cover', align: 'center' }, image: { placement: 'hero', orientation: 'landscape' } },
  { id: 'hero-editorial', name: 'Editorial hero', sectionTypes: ['hero'], settings: { layout: 'editorial', align: 'center' }, image: { placement: 'hero', orientation: 'landscape' } },
  { id: 'hero-backdrop', name: 'Backdrop hero', sectionTypes: ['hero'], settings: { layout: 'split', align: 'left', backdropPosition: 'right', backdropOpacity: 14 }, image: { placement: 'backdrop', orientation: 'landscape', decorative: true } },
  { id: 'hero-portrait', name: 'Portrait hero', sectionTypes: ['hero'], settings: { layout: 'split', align: 'left', imageFrame: 'plain', imageFit: 'contain' }, image: { placement: 'hero', orientation: 'portrait' } },
  // — Editorial: alternating splits and a centered measure. —
  { id: 'editorial-split-right', name: 'Editorial split, image right', sectionTypes: ['rich_text'], settings: { layout: 'split', imagePosition: 'right' }, image: { placement: 'split', orientation: 'landscape' } },
  { id: 'editorial-split-left', name: 'Editorial split, image left', sectionTypes: ['rich_text'], settings: { layout: 'split', imagePosition: 'left' }, image: { placement: 'split', orientation: 'landscape' } },
  { id: 'editorial-centered', name: 'Centered editorial', sectionTypes: ['rich_text'], settings: {} },
  // — Card compositions. —
  { id: 'cards-grid', name: 'Card grid', sectionTypes: ['features', 'services', 'pricing', 'team'], settings: {}, image: { placement: 'card', orientation: 'landscape' } },
  { id: 'cards-band', name: 'Card band', sectionTypes: ['features', 'services', 'pricing'], settings: { variant: 'band' }, image: { placement: 'card', orientation: 'landscape' } },
  { id: 'cards-numbered', name: 'Numbered steps', sectionTypes: ['features', 'services'], settings: { numbered: true } },
  // — Calls to action. —
  { id: 'cta-standard', name: 'Closing call to action', sectionTypes: ['cta'], settings: {} },
  { id: 'cta-choices', name: 'Path chooser', sectionTypes: ['cta'], settings: { layout: 'choices' } },
  { id: 'cta-backdrop', name: 'Call to action over photography', sectionTypes: ['cta'], settings: {}, image: { placement: 'background', orientation: 'landscape', decorative: true } },
  // — Media and remaining compositions. —
  { id: 'gallery-grid', name: 'Gallery grid', sectionTypes: ['gallery'], settings: {}, image: { placement: 'gallery', orientation: 'landscape' } },
  { id: 'image-wide', name: 'Full-width photograph', sectionTypes: ['image'], settings: {}, image: { placement: 'wide', orientation: 'landscape' } },
  { id: 'quote-centered', name: 'Centered quotation', sectionTypes: ['testimonial'], settings: {} },
  { id: 'stats-row', name: 'Statistic row', sectionTypes: ['stats'], settings: {} },
  { id: 'faq-list', name: 'Question list', sectionTypes: ['faq'], settings: {} },
  { id: 'form-centered', name: 'Centered form', sectionTypes: ['contact_form'], settings: {} },
  { id: 'products-grid', name: 'Product grid', sectionTypes: ['products'], settings: {}, image: { placement: 'card', orientation: 'any' } },
  { id: 'video-wide', name: 'Wide video', sectionTypes: ['video'], settings: {} },
  { id: 'video-portrait', name: 'Portrait film', sectionTypes: ['video'], settings: { frame: 'portrait' } },
  { id: 'booking-centered', name: 'Centered booking', sectionTypes: ['booking'], settings: {} },
];

export const SECTION_LAYOUT_BY_ID = new Map(SECTION_LAYOUTS.map((layout) => [layout.id, layout]));

const DEFAULT_LAYOUT_BY_TYPE: Record<string, string> = {
  hero: 'hero-split',
  rich_text: 'editorial-split-right',
  features: 'cards-grid',
  services: 'cards-grid',
  pricing: 'cards-grid',
  team: 'cards-grid',
  cta: 'cta-standard',
  gallery: 'gallery-grid',
  image: 'image-wide',
  testimonial: 'quote-centered',
  stats: 'stats-row',
  faq: 'faq-list',
  contact_form: 'form-centered',
  products: 'products-grid',
  video: 'video-wide',
  booking: 'booking-centered',
};

export type PageTemplateSlot = { type: string; layout: string };

export type PageTemplate = {
  id: string;
  name: string;
  /** Slugs this composition is written for (exact match wins). */
  slugs?: string[];
  /** Ordered composition: the layouts a page of this kind is built from. */
  slots: PageTemplateSlot[];
  /** Alternate hero composition, rotated in so consecutive pages of a
   * site never open with the identical hero treatment. */
  heroAlternate?: string;
};

const slot = (type: string, layout: string): PageTemplateSlot => ({ type, layout });

export const PAGE_TEMPLATES: PageTemplate[] = [
  {
    id: 'home-service-business', name: 'Home — service business',
    slugs: ['/'], heroAlternate: 'hero-cover',
    slots: [slot('hero', 'hero-split'), slot('services', 'cards-grid'), slot('rich_text', 'editorial-split-right'), slot('stats', 'stats-row'), slot('testimonial', 'quote-centered'), slot('gallery', 'gallery-grid'), slot('cta', 'cta-standard')],
  },
  {
    id: 'home-training-provider', name: 'Home — training provider',
    slugs: ['/'], heroAlternate: 'hero-split',
    slots: [slot('hero', 'hero-cover'), slot('features', 'cards-numbered'), slot('services', 'cards-grid'), slot('rich_text', 'editorial-split-left'), slot('testimonial', 'quote-centered'), slot('faq', 'faq-list'), slot('cta', 'cta-standard')],
  },
  {
    id: 'home-personal-brand', name: 'Home — personal brand',
    slugs: ['/'], heroAlternate: 'hero-split',
    slots: [slot('hero', 'hero-portrait'), slot('rich_text', 'editorial-split-right'), slot('services', 'cards-grid'), slot('gallery', 'gallery-grid'), slot('testimonial', 'quote-centered'), slot('cta', 'cta-standard')],
  },
  {
    id: 'home-retail', name: 'Home — retail',
    slugs: ['/'], heroAlternate: 'hero-split',
    slots: [slot('hero', 'hero-cover'), slot('products', 'products-grid'), slot('features', 'cards-band'), slot('rich_text', 'editorial-split-right'), slot('testimonial', 'quote-centered'), slot('cta', 'cta-standard')],
  },
  {
    id: 'home-creative-studio', name: 'Home — creative studio',
    slugs: ['/'], heroAlternate: 'hero-cover',
    slots: [slot('hero', 'hero-editorial'), slot('gallery', 'gallery-grid'), slot('services', 'cards-grid'), slot('rich_text', 'editorial-split-left'), slot('cta', 'cta-backdrop')],
  },
  {
    id: 'page-about', name: 'About',
    slugs: ['/about', '/about-us', '/our-story'], heroAlternate: 'hero-split',
    slots: [slot('hero', 'hero-editorial'), slot('rich_text', 'editorial-split-right'), slot('stats', 'stats-row'), slot('team', 'cards-grid'), slot('cta', 'cta-standard')],
  },
  {
    id: 'page-services', name: 'Services',
    slugs: ['/services', '/programs', '/offerings', '/training'], heroAlternate: 'hero-cover',
    slots: [slot('hero', 'hero-split'), slot('services', 'cards-grid'), slot('rich_text', 'editorial-split-left'), slot('pricing', 'cards-band'), slot('faq', 'faq-list'), slot('cta', 'cta-standard')],
  },
  {
    id: 'page-gallery', name: 'Gallery',
    slugs: ['/gallery', '/work', '/portfolio', '/our-work'], heroAlternate: 'hero-split',
    slots: [slot('hero', 'hero-editorial'), slot('gallery', 'gallery-grid'), slot('cta', 'cta-standard')],
  },
  {
    id: 'page-contact', name: 'Contact',
    slugs: ['/contact', '/book', '/booking', '/apply'], heroAlternate: 'hero-editorial',
    slots: [slot('hero', 'hero-split'), slot('contact_form', 'form-centered'), slot('rich_text', 'editorial-centered')],
  },
  {
    id: 'page-standard', name: 'Standard page',
    heroAlternate: 'hero-editorial',
    slots: [slot('hero', 'hero-split'), slot('rich_text', 'editorial-split-right'), slot('features', 'cards-grid'), slot('cta', 'cta-standard')],
  },
];

export const PAGE_TEMPLATE_BY_ID = new Map(PAGE_TEMPLATES.map((template) => [template.id, template]));

function sectionTypesOf(page: TenantSitePage): string[] {
  return (page.sections || []).filter((section) => section.visible !== false).map((section) => section.type);
}

/** Score a page template against a page: an exact slug match dominates;
 * otherwise the composition whose slots cover the page's actual section
 * types best. Deterministic — ties resolve in library order. */
export function scorePageTemplate(template: PageTemplate, page: TenantSitePage): number {
  const types = sectionTypesOf(page);
  let score = 0;
  if (template.slugs?.includes(page.slug)) score += 100;
  if (page.slug === '/' && !template.id.startsWith('home-')) score -= 50;
  if (page.slug !== '/' && template.id.startsWith('home-')) score -= 50;
  const slotTypes = new Set(template.slots.map((entry) => entry.type));
  for (const type of new Set(types)) if (slotTypes.has(type)) score += 4;
  // A products page is a retail composition even before slug scoring.
  if (types.includes('products') && template.slots.some((entry) => entry.type === 'products')) score += 12;
  if (types.includes('team') && template.slots.some((entry) => entry.type === 'team')) score += 8;
  return score;
}

export function choosePageTemplate(page: TenantSitePage): PageTemplate {
  let best = PAGE_TEMPLATE_BY_ID.get('page-standard')!;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const template of PAGE_TEMPLATES) {
    const score = scorePageTemplate(template, page);
    if (score > bestScore) {
      best = template;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Assign library layouts to every section of a config, deterministically.
 * The generator's sections keep their copy and their order; the engine
 * decides the composition — which hero treatment, which side the
 * editorial image sits on (alternating within the page), when the one
 * band moment lands — and stamps `settings.layoutId` so the publish gate
 * can verify a real layout from this library dressed the page.
 */
export function assignLayouts(config: TenantSiteConfig): { config: TenantSiteConfig; pageTemplates: Record<string, string> } {
  const result = structuredClone(config);
  const pageTemplates: Record<string, string> = {};
  let previousHeroLayout: string | null = null;

  const preferences = result.meta?.designPreferences as Record<string, unknown> | undefined;
  const homepageLayout = preferences?.layout;
  const chosenHero = homepageLayout === 'cover' || homepageLayout === 'editorial' || homepageLayout === 'split'
    ? `hero-${homepageLayout}`
    : undefined;
  for (const page of result.pages || []) {
    const template = choosePageTemplate(page);
    pageTemplates[page.slug] = template.id;
    const usedSlots = new Set<number>();
    let splitCount = 0;

    for (const section of page.sections || []) {
      if (section.visible === false) continue;
      // Find the template's first unused slot for this section type.
      let layoutId: string | undefined;
      template.slots.forEach((entry, index) => {
        if (layoutId || usedSlots.has(index) || entry.type !== section.type) return;
        layoutId = entry.layout;
        usedSlots.add(index);
      });
      if (!layoutId) {
        if (section.type === 'rich_text') {
          // Editorial splits alternate sides down the page — the rhythm
          // the prompt used to beg the model for, now guaranteed.
          layoutId = splitCount % 2 === 0 ? 'editorial-split-right' : 'editorial-split-left';
        } else {
          layoutId = DEFAULT_LAYOUT_BY_TYPE[section.type];
        }
      }
      if (section.type === 'hero' && page.slug === '/' && chosenHero && previousHeroLayout === null) layoutId = chosenHero;
      if (section.type === 'rich_text' && layoutId?.startsWith('editorial-split')) splitCount += 1;
      if (section.type === 'hero' && layoutId && layoutId === previousHeroLayout && template.heroAlternate) {
        layoutId = template.heroAlternate;
      }
      if (section.type === 'hero' && layoutId) previousHeroLayout = layoutId;
      if (!layoutId) continue;
      const layout = SECTION_LAYOUT_BY_ID.get(layoutId);
      if (!layout) continue;
      section.settings = { ...(section.settings || {}), ...layout.settings, layoutId: layout.id };
    }
  }
  return { config: result, pageTemplates };
}

/** The layout a section was dressed with, when the engine dressed it. */
export function layoutOf(section: TenantSiteSection): SectionLayout | undefined {
  const id = typeof section.settings?.layoutId === 'string' ? section.settings.layoutId : '';
  return id ? SECTION_LAYOUT_BY_ID.get(id) : undefined;
}
