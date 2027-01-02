import { getTemplateById } from '@/lib/templates/designs';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig, TenantSitePage, TenantSiteSection } from '@/lib/tenant/site-types';
import type { BrandKit } from './asset-engine/brand-kit';
import { readWebsiteDesign } from './design-choices';
import { getTemplateSummary } from './template-catalog';
import { getTemplateDefinition, type TemplateDefinition } from './templates';

/**
 * Turns a catalog template into a real site config + brand kit, ready
 * for the same asset-engine + commit path the AI generation route
 * uses. The template supplies complete sample content; the engine
 * dresses it (kit in force, layouts assigned, pictures resolved
 * through generate-on-miss), and the draft is stamped as template
 * sample content so the interview/claims step replaces it with the
 * customer's own verified material before anything publishes.
 */

export type BuiltTemplateSite = {
  config: TenantSiteConfig;
  kit: BrandKit;
  definition: TemplateDefinition;
};

function sectionContent(page: TenantSitePage | undefined, type: string): Record<string, unknown> | undefined {
  return page?.sections.find((section: TenantSiteSection) => section.type === type)?.content;
}

function itemsOf(content: Record<string, unknown> | undefined): Array<Record<string, unknown>> {
  return Array.isArray(content?.items) ? (content.items as Array<Record<string, unknown>>) : [];
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export function kitForTemplate(definition: TemplateDefinition, businessName: string): BrandKit {
  const summary = definition.summary;
  const design = getTemplateById(summary.designSystemId);
  if (!design) throw new Error(`Template ${summary.id} references unknown design system ${summary.designSystemId}`);
  return {
    businessName,
    templateId: design.id,
    templateName: design.name,
    primaryColor: design.colors.primary,
    secondaryColor: design.colors.secondary,
    accentColor: design.colors.accent,
    backgroundColor: design.colors.background,
    textColor: design.colors.text,
    headingFont: design.fonts.heading,
    bodyFont: design.fonts.body,
    googleFontsUrl: design.fonts.googleFontsUrl,
    headingStyle: /playfair|merriweather|georgia/i.test(design.fonts.heading) ? 'serif' : 'sans',
    logoText: businessName,
    tagline: summary.tagline,
    source: 'design-picker',
  };
}

export function buildTemplateSiteConfig(templateId: string, options: { businessName?: string } = {}): BuiltTemplateSite | null {
  const summary = getTemplateSummary(templateId);
  const definition = getTemplateDefinition(templateId);
  if (!summary || !definition) return null;
  const design = getTemplateById(summary.designSystemId);
  if (!design) return null;

  const sampleName = summary.sampleBusinessName;
  const businessName = (options.businessName || '').trim().slice(0, 120) || sampleName;

  // Deep-clone the authored pages; when the customer brings their own
  // business name, the sample name — full and short brand forms — is
  // swapped for theirs throughout the copy so the draft is already
  // theirs to edit.
  const swapName = (value: string): string => {
    if (businessName === sampleName) return value;
    let result = value.split(sampleName).join(businessName);
    if (summary.sampleBrandShort) result = result.split(summary.sampleBrandShort).join(businessName);
    return result;
  };
  let pages = structuredClone(definition.pages) as TenantSitePage[];
  if (businessName !== sampleName) {
    pages = JSON.parse(swapName(JSON.stringify(pages))) as TenantSitePage[];
  }

  const fallback = buildDefaultSiteConfig({
    organizationName: businessName,
    industry: summary.industryLabel,
    contactEmail: definition.contactEmail,
  });

  const home = pages.find((entry) => entry.slug === '/') || pages[0];
  const heroContent = sectionContent(home, 'hero');
  const servicesContent = sectionContent(home, 'services');
  const featuresContent = sectionContent(home, 'features');
  const statsContent = sectionContent(home, 'stats');
  const testimonialContent = sectionContent(home, 'testimonial');

  const programs = itemsOf(servicesContent).map((item) => ({
    name: text(item.title, text(item.name, 'Service')),
    description: text(item.description, text(item.text)),
    ...(text(item.price) ? { duration: text(item.price) } : {}),
  }));

  const productItems = pages.flatMap((entry) => entry.sections
    .filter((section) => section.type === 'products')
    .flatMap((section) => itemsOf(section.content)));
  const seenProducts = new Set<string>();
  const products = productItems
    .map((item) => ({
      name: text(item.name, text(item.title, 'Product')),
      description: text(item.description, text(item.text)),
      ...(text(item.price) ? { price: text(item.price) } : {}),
      ...(text(item.href) ? { href: text(item.href) } : {}),
      ...(text(item.offerId) ? { offerId: text(item.offerId) } : {}),
      category: summary.formatLabel,
    }))
    .filter((item) => {
      const key = item.name.toLowerCase();
      if (seenProducts.has(key)) return false;
      seenProducts.add(key);
      return true;
    });

  const featureSource = itemsOf(featuresContent).length ? itemsOf(featuresContent) : itemsOf(servicesContent);
  const designPreferences = readWebsiteDesign({ template: summary.designChoiceId, designSystem: summary.designSystemId, layout: summary.heroLayout, heroScheme: summary.heroScheme });

  const config: TenantSiteConfig = ensureComposableSiteConfig({
    ...fallback,
    template: {
      id: design.id,
      name: design.name,
      fonts: { heading: design.fonts.heading, body: design.fonts.body, googleFontsUrl: design.fonts.googleFontsUrl },
      colors: { ...design.colors },
      style: {
        borderRadius: design.style.borderRadius,
        shadows: design.style.shadows,
        buttonStyle: design.style.buttonStyle,
        cardStyle: design.style.cardStyle,
        headerStyle: design.style.headerStyle,
        heroStyle: summary.heroLayout,
        spacing: design.style.spacing,
        headingStyle: /playfair|merriweather|georgia/i.test(design.fonts.heading) ? 'serif' : 'sans',
      },
    },
    branding: {
      primaryColor: design.colors.primary,
      secondaryColor: design.colors.secondary,
      accentColor: design.colors.accent,
      backgroundColor: design.colors.background,
      textColor: design.colors.text,
      logoText: businessName,
      tagline: summary.tagline,
    },
    homepage: {
      heroTitle: text(heroContent?.title, summary.heroTitle),
      heroSubtitle: text(heroContent?.text, summary.heroText),
      heroCtaText: text(heroContent?.buttonText, 'Get started'),
      heroCtaHref: text(heroContent?.buttonHref, '/contact'),
      features: featureSource.slice(0, 6).map((item) => ({
        title: text(item.title, text(item.name, 'Feature')),
        description: text(item.description, text(item.text)),
      })),
    },
    programs,
    ...(products.length ? { products } : {}),
    contact: {
      email: definition.contactEmail,
      phone: definition.contactPhone,
      address: definition.location,
    },
    ...(testimonialContent
      ? { testimonial: { quote: text(testimonialContent.quote), author: text(testimonialContent.author) } }
      : {}),
    footer: {
      ...fallback.footer,
      description: swapName(definition.footerDescription),
      contactEmail: definition.contactEmail,
      showContactDetails: true,
    },
    seo: {
      title: `${businessName} — ${summary.tagline}`,
      description: summary.description,
      keywords: definition.seoKeywords,
    },
    meta: {
      ...(fallback.meta || {}),
      creationMode: 'template',
      builderTemplateId: summary.id,
      builderTemplateName: `${summary.name} ${summary.styleTag}`,
      designSystem: design.id,
      designDirection: summary.designChoiceId,
      designPreferences,
      designQuality: 'premium',
      premiumTemplateVersion: 2,
      templateSample: true,
      templateSampleBusiness: sampleName,
      parisInterviewCompleted: false,
      requiresContentReview: true,
      generatedBy: 'elevate-template-library',
      generatedAt: new Date().toISOString(),
      ...(itemsOf(statsContent).length ? { templateStats: itemsOf(statsContent) } : {}),
    },
    pages,
  });

  return { config, kit: kitForTemplate(definition, businessName), definition };
}
