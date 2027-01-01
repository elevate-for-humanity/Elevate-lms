import { describe, expect, it } from 'vitest';
import { TEMPLATE_DESIGNS, getTemplateById } from '@/lib/templates/designs';
import { validateSiteConfig } from '@/lib/tenant/site-validation';
import {
  TEMPLATE_CATALOG,
  TEMPLATE_INDUSTRIES,
  getTemplateSummary,
} from '@/lib/website-builder/template-catalog';
import {
  allTemplateDefinitions,
  catalogIdsWithoutDefinitions,
  getTemplateDefinition,
} from '@/lib/website-builder/templates';
import { buildTemplateSiteConfig, kitForTemplate } from '@/lib/website-builder/template-build';
import {
  WEBSITE_TEMPLATES,
  applyWebsiteDesign,
  readWebsiteDesign,
} from '@/lib/website-builder/design-choices';
import { runAssetEngine } from '@/lib/website-builder/asset-engine';
import { validateAssetEngineProvenance } from '@/lib/website-builder/asset-engine/gate';
import { SECTION_LAYOUT_BY_ID } from '@/lib/website-builder/asset-engine/layout-library';
import type { PicturePipelineDeps } from '@/lib/website-builder/asset-engine/picture-pipeline';
import type { BrandKit } from '@/lib/website-builder/asset-engine/brand-kit';

/**
 * The Elevate template library (Dec 31, 2026): ten complete, authored
 * templates as first-class catalog entries, each buildable into a
 * real draft through the same asset engine the AI generation route
 * uses — kit in force, layouts from the library, pictures resolved,
 * provenance recorded.
 */

function engineDeps(): Omit<PicturePipelineDeps, 'brandKit'> {
  return {
    listOwnAssets: async () => [],
    searchLicensed: async (brief: string) => [{
      provider: 'pexels',
      providerItemId: `brief-${Math.abs([...brief].reduce((acc, ch) => acc + ch.charCodeAt(0), 0))}`,
      title: brief,
      itemUrl: 'https://www.pexels.com/photo/stub',
      license: { provider: 'pexels', itemId: 'stub' },
    }],
    storeLicensed: async (candidate) => ({
      url: `https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/engine/pexels-${candidate.providerItemId}.jpg`,
    }),
    storeGenerated: async () => ({
      url: 'https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/engine/graphic.svg',
    }),
  } as Omit<PicturePipelineDeps, 'brandKit'>;
}

function allHrefs(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((entry) => allHrefs(entry, found));
  else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if ((key === 'href' || key === 'buttonHref' || key === 'secondaryButtonHref' || key === 'url' || key === 'bookingUrl') && typeof entry === 'string') found.push(entry);
      else allHrefs(entry, found);
    }
  }
  return found;
}

describe('template catalog', () => {
  it('ships exactly the ten Phase 1 templates, uniquely identified', () => {
    expect(TEMPLATE_CATALOG).toHaveLength(10);
    expect(new Set(TEMPLATE_CATALOG.map((entry) => entry.id)).size).toBe(10);
    expect(catalogIdsWithoutDefinitions()).toEqual([]);
    expect(allTemplateDefinitions()).toHaveLength(10);
  });

  it('every entry carries the full catalog shape', () => {
    for (const entry of TEMPLATE_CATALOG) {
      expect(entry.name.length).toBeGreaterThan(2);
      expect(entry.styleTag).toMatch(/^\(.+\)$/);
      expect(TEMPLATE_INDUSTRIES.some((industry) => industry.id === entry.industry)).toBe(true);
      expect(entry.goodFor.length).toBeGreaterThan(20);
      expect(entry.description.length).toBeGreaterThan(40);
      expect(getTemplateById(entry.designSystemId)).toBeTruthy();
      expect(WEBSITE_TEMPLATES.some((look) => look.id === entry.designChoiceId)).toBe(true);
      expect(entry.previewImage).toBe(`/images/website-templates/${entry.id}.webp`);
      expect(entry.pages.length).toBeGreaterThanOrEqual(5);
      expect(entry.pages[0].slug).toBe('/');
      expect(entry.includes.length).toBeGreaterThanOrEqual(5);
      // Marketplace extension point (Phase 2): platform listing, no price.
      expect(entry.listing.status).toBe('platform');
      expect(entry.listing.priceCents).toBeNull();
      expect(entry.listing.creatorId).toBeTruthy();
    }
  });
});

describe('authored template definitions', () => {
  it('every template is a complete multi-page site, never a shell', () => {
    for (const definition of allTemplateDefinitions()) {
      expect(definition.pages.length).toBeGreaterThanOrEqual(5);
      const serialized = JSON.stringify(definition.pages).toLowerCase();
      expect(serialized).not.toContain('lorem');
      expect(serialized).not.toContain('placeholder');
      const slugs = new Set(definition.pages.map((entry) => entry.slug));
      for (const entry of definition.pages) {
        expect(entry.sections.length).toBeGreaterThanOrEqual(3);
        expect(entry.sections.some((section) => section.type === 'hero')).toBe(true);
        for (const section of entry.sections) {
          expect(section.id).toBeTruthy();
          expect(Object.keys(section.content).length).toBeGreaterThan(0);
        }
        // No broken internal links inside the template's own pages.
        for (const href of allHrefs(entry.sections)) {
          if (href.startsWith('/')) expect(slugs.has(href.split('#')[0])).toBe(true);
        }
      }
      const home = definition.pages.find((entry) => entry.slug === '/');
      expect(home!.sections.length).toBeGreaterThanOrEqual(5);
      expect(getTemplateDefinition(definition.summary.id)).toBe(definition);
      expect(getTemplateSummary(definition.summary.id)?.sampleBusinessName).toBe(definition.summary.sampleBusinessName);
    }
  });
});

describe('template build through the real engine path', () => {
  it('builds a valid config dressed in the template design system', () => {
    for (const summary of TEMPLATE_CATALOG) {
      const built = buildTemplateSiteConfig(summary.id);
      expect(built).not.toBeNull();
      const { config, kit } = built!;
      const design = getTemplateById(summary.designSystemId)!;
      expect(config.template.id).toBe(design.id);
      expect(config.template.name).toBe(design.name);
      expect(config.branding.primaryColor).toBe(design.colors.primary);
      expect(config.branding.logoText).toBe(summary.sampleBusinessName);
      expect(config.meta?.builderTemplateId).toBe(summary.id);
      expect(config.meta?.templateSample).toBe(true);
      expect(config.meta?.designQuality).toBe('premium');
      expect(config.meta?.premiumTemplateVersion).toBe(2);
      expect(config.meta?.designPreferences).toMatchObject({ designSystem: design.id, layout: summary.heroLayout, heroScheme: summary.heroScheme });
      expect(config.meta?.parisInterviewCompleted).toBe(false);
      expect(kit.primaryColor).toBe(design.colors.primary);
      expect(kit.headingFont).toBe(design.fonts.heading);
      const validation = validateSiteConfig(config, { forGeneration: true });
      // The only permissible findings are claim-verification ones: a
      // template's sample statistics, testimonials, and prices are
      // claims about a fictional business and can never be
      // pre-verified — the claims step replaces/verifies them, and
      // publishing stays blocked until then. Everything else about
      // the built draft must be structurally clean.
      const structural = validation.errors.filter((issue) => !['unverified_public_claim', 'public_claim_value_mismatch'].includes(issue.code));
      expect(structural, `${summary.id}: ${JSON.stringify(structural)}`).toEqual([]);
    }
  });

  it('runs the asset engine end to end: layouts assigned, pictures resolved, provenance valid', async () => {
    for (const summary of TEMPLATE_CATALOG) {
      const built = buildTemplateSiteConfig(summary.id)!;
      const { config } = await runAssetEngine(built.config, built.kit, engineDeps());
      for (const entry of config.pages || []) {
        for (const section of entry.sections) {
          const layoutId = section.settings?.layoutId;
          expect(typeof layoutId, `${summary.id}/${entry.slug}/${section.id}`).toBe('string');
          expect(SECTION_LAYOUT_BY_ID.has(layoutId as string)).toBe(true);
          // A gallery the pipeline populated is fully populated —
          // never a half-filled grid.
          if (section.type === 'gallery') {
            const items = Array.isArray(section.content.items) ? section.content.items as Array<Record<string, unknown>> : [];
            for (const item of items) expect(typeof item.image).toBe('string');
          }
        }
      }
      // The home hero always lands a picture through the pipeline.
      const home = (config.pages || []).find((entry) => entry.slug === '/');
      const homeHero = home?.sections.find((section) => section.type === 'hero');
      expect(typeof homeHero?.content.image).toBe('string');
      const provenanceIssues = validateAssetEngineProvenance(config);
      expect(provenanceIssues, `${summary.id}: ${JSON.stringify(provenanceIssues)}`).toEqual([]);
      // Post-engine, the draft is structurally clean; the only
      // remaining findings are the template's sample claims awaiting
      // the claims step (publishing stays blocked on those by the
      // platform's existing publish QA).
      const validation = validateSiteConfig(config);
      const structural = validation.errors.filter((issue) => !['unverified_public_claim', 'public_claim_value_mismatch'].includes(issue.code));
      expect(structural, `${summary.id}: ${JSON.stringify(structural)}`).toEqual([]);
    }
  }, 120000);

  it('swaps the sample business name for the customer’s own name', () => {
    const built = buildTemplateSiteConfig('cleaning-service', { businessName: 'Acme Cleaners LLC' })!;
    expect(JSON.stringify(built.config.pages)).not.toContain('BrightNest');
    expect(built.config.branding.logoText).toBe('Acme Cleaners LLC');
    expect(built.kit.businessName).toBe('Acme Cleaners LLC');
    expect(built.config.meta?.templateSampleBusiness).toBe('BrightNest Cleaning Co.');
  });

  it('kitForTemplate matches the design system palette and type', () => {
    const definition = getTemplateDefinition('barber-shop')!;
    const kit: BrandKit = kitForTemplate(definition, 'Sharp Line Barbers');
    const design = TEMPLATE_DESIGNS.find((entry) => entry.id === 'bold-energy')!;
    expect(kit.primaryColor).toBe(design.colors.primary);
    expect(kit.templateId).toBe('bold-energy');
    expect(kit.source).toBe('design-picker');
  });
});

describe('design-system wiring in the design picker choices', () => {
  it('readWebsiteDesign carries a valid design system and drops an unknown one', () => {
    expect(readWebsiteDesign({ designSystem: 'industrial' }).designSystem).toBe('industrial');
    expect(readWebsiteDesign({ designSystem: 'not-a-system' }).designSystem).toBeUndefined();
    expect(readWebsiteDesign({}).designSystem).toBeUndefined();
  });

  it('applyWebsiteDesign dresses the template block in the chosen design system', () => {
    const built = buildTemplateSiteConfig('fitness-wellness')!;
    const before = structuredClone(built.config);
    const dressed = applyWebsiteDesign(built.config, { template: 'modern', layout: 'split', density: 'comfortable', speaker: 'warm', narration: true, imageStyle: 'customer', designSystem: 'warm-community' });
    const design = getTemplateById('warm-community')!;
    expect(dressed.template.id).toBe('warm-community');
    expect(dressed.template.name).toBe(design.name);
    expect(dressed.template.fonts?.heading).toBe(design.fonts.heading);
    expect(dressed.template.colors?.primary).toBe(design.colors.primary);
    expect(dressed.meta?.designSystem).toBe('warm-community');
    // Without a design system in the choices, the classic path leaves
    // the template identity alone (the built config keeps its own
    // design-system stamp from the template it was built from).
    const classic = applyWebsiteDesign(built.config, readWebsiteDesign({ template: 'modern' }));
    expect(classic.template.id).toBe(before.template.id);
    expect(classic.meta?.designSystem).toBe(before.meta?.designSystem);
  });
});
