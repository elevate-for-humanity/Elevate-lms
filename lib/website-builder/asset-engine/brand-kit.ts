import { WEBSITE_TEMPLATES, type WebsiteDesignChoices } from '../design-choices';
import { getTemplateById } from '@/lib/templates/designs';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

/**
 * The brand kit — the business's own identity, required before the
 * builder generates anything.
 *
 * The Dec 25 failures share this root: generation ran with no brand kit
 * in force. One site shipped wearing the generic starter palette nobody
 * chose (the Flat UI defaults), and Paul McIntosh's regeneration
 * overwrote his approved navy-and-gold identity with those same defaults
 * because nothing in the system treated his existing branding as a kit
 * to preserve. Now the kit is a first-class input with a resolution
 * order, and "no kit" is a named stop — the build asks for the brand
 * (or a design choice, which IS a brand decision) instead of silently
 * defaulting:
 *
 *   1. an explicit kit supplied with the request (owner-supplied);
 *   2. the branding of the site being regenerated, when it is a real
 *      chosen palette — an existing identity is preserved, never
 *      overwritten by a regeneration;
 *   3. the customer's design-picker choice (a template from the library
 *      is a deliberate brand decision), with any brand colors the
 *      customer typed into the interview overriding the template's;
 *   4. otherwise: missing — generation does not start.
 *
 * Worked example (verified against production, Dec 25, 2026): Paul
 * McIntosh's kit — primary #102B3F, secondary #7D5F2C, accent #CAA96C,
 * background #FBF8F1, text #162C3B, headings Georgia, body Inter, logo
 * text "PAUL MCINTOSH". A regeneration carrying that kit in force can
 * no longer land wearing #3498db.
 */

export type BrandKitSource = 'owner-supplied' | 'existing-site' | 'design-picker';

export type BrandKit = {
  businessName: string;
  /** The design-library template the kit's typography comes from. */
  templateId: string;
  templateName: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  textColor: string;
  headingFont: string;
  bodyFont: string;
  googleFontsUrl?: string;
  headingStyle: 'serif' | 'sans';
  logoText: string;
  logoImage?: string;
  tagline?: string;
  source: BrandKitSource;
};

/** The un-chosen starter palette (the same signature the publish gate
 * blocks). A branding block still wearing it is not a kit. */
export const SCAFFOLD_BRANDING = {
  primaryColor: '#3498db',
  secondaryColor: '#2ecc71',
  accentColor: '#f1c40f',
  backgroundColor: '#ecf0f1',
} as const;

export function isScaffoldBranding(branding: Partial<TenantSiteConfig['branding']> | undefined | null): boolean {
  if (!branding) return false;
  const hits = (Object.keys(SCAFFOLD_BRANDING) as Array<keyof typeof SCAFFOLD_BRANDING>)
    .filter((key) => (branding[key] || '').trim().toLowerCase() === SCAFFOLD_BRANDING[key]).length;
  return hits >= 3;
}

const GOOGLE_FONT_URLS: Record<string, string> = {
  Inter: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap',
  'Playfair Display': 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700;800&family=Source+Sans+3:wght@400;500;600;700&display=swap',
  'Source Sans 3': 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700;800&family=Source+Sans+3:wght@400;500;600;700&display=swap',
  'Space Grotesk': 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=DM+Sans:wght@400;500;600;700&display=swap',
  'DM Sans': 'https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=DM+Sans:wght@400;500;600;700&display=swap',
  Merriweather: 'https://fonts.googleapis.com/css2?family=Merriweather:wght@700;900&family=Lato:wght@400;700&display=swap',
  Lato: 'https://fonts.googleapis.com/css2?family=Merriweather:wght@700;900&family=Lato:wght@400;700&display=swap',
};

/** Typography pairings for the design-library templates. The serif
 * pairings match the premium stylesheet, which sets Georgia serif
 * headings for the executive, botanical and minimal directions. */
const TEMPLATE_TYPOGRAPHY: Record<string, { heading: string; body: string; headingStyle: 'serif' | 'sans' }> = {
  executive: { heading: 'Georgia', body: 'Inter', headingStyle: 'serif' },
  botanical: { heading: 'Georgia', body: 'Inter', headingStyle: 'serif' },
  minimal: { heading: 'Georgia', body: 'Inter', headingStyle: 'serif' },
  modern: { heading: 'Inter', body: 'Inter', headingStyle: 'sans' },
  retail: { heading: 'Inter', body: 'Inter', headingStyle: 'sans' },
  creative: { heading: 'Space Grotesk', body: 'DM Sans', headingStyle: 'sans' },
};

export function normalizeHex(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) return null;
  const hex = match[1].toLowerCase();
  return '#' + (hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex);
}

/** Pull explicit hex colors out of free text (an interview brand answer
 * like "deep navy #102B3F with gold #CAA96C on warm paper"). Colors are
 * returned in the order found; callers map them onto kit roles by the
 * words around them only when a role word is present — otherwise the
 * first three fill primary / accent / background in order. */
export function parseBrandHexes(text: string): string[] {
  const found = [...text.matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)]
    .map((match) => normalizeHex(match[0]))
    .filter((value): value is string => Boolean(value));
  return [...new Set(found)];
}

function fontsUrlFor(heading: string, body: string): string | undefined {
  return GOOGLE_FONT_URLS[heading] || GOOGLE_FONT_URLS[body];
}

export function kitFromDesignTemplate(templateId: string, businessName: string): BrandKit {
  const fullDesign = getTemplateById(templateId);
  if (fullDesign) {
    const { colors, fonts } = fullDesign;
    return {
      businessName,
      templateId: fullDesign.id,
      templateName: fullDesign.name,
      primaryColor: colors.primary,
      secondaryColor: colors.secondary,
      accentColor: colors.accent,
      backgroundColor: colors.background,
      textColor: colors.text,
      headingFont: fonts.heading,
      bodyFont: fonts.body,
      googleFontsUrl: fonts.googleFontsUrl,
      headingStyle: /playfair|merriweather|georgia/i.test(fonts.heading) ? 'serif' : 'sans',
      logoText: businessName,
      source: 'design-picker',
    };
  }
  const template = WEBSITE_TEMPLATES.find((entry) => entry.id === templateId) || WEBSITE_TEMPLATES[0];
  const [primary, accent, background] = template.colors;
  const type = TEMPLATE_TYPOGRAPHY[template.id] || TEMPLATE_TYPOGRAPHY.executive;
  return {
    businessName,
    templateId: template.id,
    templateName: template.name,
    primaryColor: primary,
    secondaryColor: accent,
    accentColor: accent,
    backgroundColor: background,
    textColor: '#17251c',
    headingFont: type.heading,
    bodyFont: type.body,
    googleFontsUrl: fontsUrlFor(type.heading, type.body),
    headingStyle: type.headingStyle,
    logoText: businessName,
    source: 'design-picker',
  };
}

function kitFromBranding(
  branding: TenantSiteConfig['branding'],
  template: TenantSiteConfig['template'] | undefined,
  businessName: string,
  source: BrandKitSource,
): BrandKit {
  const designTemplate = WEBSITE_TEMPLATES.find((entry) => entry.name === template?.name);
  const fullDesign = template?.id ? getTemplateById(template.id) : undefined;
  const templateId = fullDesign?.id || designTemplate?.id || 'executive';
  const type = TEMPLATE_TYPOGRAPHY[designTemplate?.id || 'executive'];
  const heading = template?.fonts?.heading || type.heading;
  const body = template?.fonts?.body || type.body;
  return {
    businessName,
    templateId,
    templateName: template?.name || designTemplate?.name || 'Executive Luxury',
    primaryColor: normalizeHex(branding.primaryColor) || '#17251c',
    secondaryColor: normalizeHex(branding.secondaryColor) || normalizeHex(branding.accentColor) || '#17251c',
    accentColor: normalizeHex(branding.accentColor) || normalizeHex(branding.secondaryColor) || '#17251c',
    backgroundColor: normalizeHex(branding.backgroundColor) || '#ffffff',
    textColor: normalizeHex(branding.textColor) || '#17251c',
    headingFont: heading,
    bodyFont: body,
    googleFontsUrl: template?.fonts?.googleFontsUrl || fontsUrlFor(heading, body),
    headingStyle: template?.style?.headingStyle === 'serif' || heading === 'Georgia' ? 'serif' : type.headingStyle,
    logoText: branding.logoText || businessName,
    logoImage: branding.logoImage || undefined,
    tagline: branding.tagline || undefined,
    source,
  };
}

function readExplicitKit(raw: unknown, businessName: string): BrandKit | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const primary = normalizeHex(value.primaryColor);
  const accent = normalizeHex(value.accentColor) || normalizeHex(value.secondaryColor);
  const background = normalizeHex(value.backgroundColor);
  if (!primary || !accent || !background) return null;
  const requestedId = typeof value.templateId === 'string' ? value.templateId : '';
  const fullDesign = getTemplateById(requestedId);
  const templateId = fullDesign?.id || (WEBSITE_TEMPLATES.some((t) => t.id === requestedId) ? requestedId : 'executive');
  const type = fullDesign ? { heading: fullDesign.fonts.heading, body: fullDesign.fonts.body, headingStyle: /playfair|merriweather|georgia/i.test(fullDesign.fonts.heading) ? 'serif' as const : 'sans' as const } : TEMPLATE_TYPOGRAPHY[templateId];
  const heading = typeof value.headingFont === 'string' && value.headingFont.trim() ? value.headingFont.trim() : type.heading;
  const body = typeof value.bodyFont === 'string' && value.bodyFont.trim() ? value.bodyFont.trim() : type.body;
  return {
    businessName,
    templateId,
    templateName: fullDesign?.name || WEBSITE_TEMPLATES.find((t) => t.id === templateId)?.name || 'Executive Luxury',
    primaryColor: primary,
    secondaryColor: normalizeHex(value.secondaryColor) || accent,
    accentColor: accent,
    backgroundColor: background,
    textColor: normalizeHex(value.textColor) || '#17251c',
    headingFont: heading,
    bodyFont: body,
    googleFontsUrl: fullDesign && heading === fullDesign.fonts.heading && body === fullDesign.fonts.body ? fullDesign.fonts.googleFontsUrl : fontsUrlFor(heading, body),
    headingStyle: heading === 'Georgia' || heading === 'Playfair Display' || heading === 'Merriweather' ? 'serif' : type.headingStyle,
    logoText: typeof value.logoText === 'string' && value.logoText.trim() ? value.logoText.trim() : businessName,
    logoImage: typeof value.logoImage === 'string' && value.logoImage.trim() ? value.logoImage.trim() : undefined,
    tagline: typeof value.tagline === 'string' && value.tagline.trim() ? value.tagline.trim() : undefined,
    source: 'owner-supplied',
  };
}

export type BrandKitResolution =
  // The repo tsconfig runs with strictNullChecks off, which disables
  // discriminant narrowing (see lib/invicta/job-gate.ts) — each variant
  // declares the other variant's field as always-undefined so call
  // sites can read it off the union directly.
  | { ok: true; kit: BrandKit; missing?: undefined }
  | { ok: false; kit?: undefined; missing: string[] };

/**
 * Resolve the brand kit for a generation request, in the order documented
 * above. `missing` names exactly what the customer must supply or choose
 * — the routes turn it into the build's ask, and generation never starts
 * without a kit.
 */
export function resolveBrandKit(input: {
  businessName: string;
  explicitKit?: unknown;
  answers?: Record<string, string>;
  /** True when the client actually sent design preferences (a picker
   * choice), as opposed to server-side defaults filling them in. */
  designChosen?: boolean;
  designPreferences?: WebsiteDesignChoices;
  designDirection?: string | null;
  existingConfig?: TenantSiteConfig | null;
}): BrandKitResolution {
  const { businessName } = input;

  const explicit = readExplicitKit(input.explicitKit, businessName);
  if (explicit) return { ok: true, kit: explicit };

  const existing = input.existingConfig;
  if (existing?.branding && !isScaffoldBranding(existing.branding) && normalizeHex(existing.branding.primaryColor)) {
    return { ok: true, kit: kitFromBranding(existing.branding, existing.template, businessName, 'existing-site') };
  }

  const answers = input.answers || {};
  const typedHexes = parseBrandHexes([answers.brand, answers.brandColors, answers.colors].filter(Boolean).join(' '));
  const chosenTemplate = (input.designChosen ? input.designPreferences?.designSystem : undefined)
    || input.designDirection
    || (input.designChosen ? input.designPreferences?.template : undefined)
    || (answers.templateId && WEBSITE_TEMPLATES.some((t) => t.id === answers.templateId) ? answers.templateId : undefined);

  if (chosenTemplate || typedHexes.length >= 3) {
    const kit = kitFromDesignTemplate(chosenTemplate || input.designPreferences?.template || 'executive', businessName);
    if (typedHexes.length) {
      // Colors the customer typed are their brand, whatever the picker
      // said: they override the template palette role by role.
      kit.primaryColor = typedHexes[0];
      if (typedHexes[1]) { kit.accentColor = typedHexes[1]; kit.secondaryColor = typedHexes[1]; }
      if (typedHexes[2]) kit.backgroundColor = typedHexes[2];
      if (typedHexes[3]) kit.textColor = typedHexes[3];
      kit.source = 'owner-supplied';
    }
    if (typeof answers.logoText === 'string' && answers.logoText.trim()) kit.logoText = answers.logoText.trim();
    return { ok: true, kit };
  }

  return {
    ok: false,
    missing: [
      'a design direction (choose a template in the builder), or',
      'your brand colors (primary, accent and background hex values), or',
      'an existing site with your branding already set',
    ],
  };
}

/** Put a resolved kit in force on a config: branding at full strength,
 * template typography and palette from the kit. Deterministic — whatever
 * the generator's shell proposed for branding is replaced by the kit. */
export function applyBrandKit(config: TenantSiteConfig, kit: BrandKit): TenantSiteConfig {
  const result = structuredClone(config);
  result.branding = {
    ...result.branding,
    primaryColor: kit.primaryColor,
    secondaryColor: kit.secondaryColor,
    accentColor: kit.accentColor,
    backgroundColor: kit.backgroundColor,
    textColor: kit.textColor,
    logoText: kit.logoText || result.branding.logoText || kit.businessName,
    ...(kit.logoImage ? { logoImage: kit.logoImage } : {}),
    ...(kit.tagline ? { tagline: kit.tagline } : {}),
  };
  result.template = {
    ...result.template,
    name: kit.templateName,
    fonts: {
      heading: kit.headingFont,
      body: kit.bodyFont,
      ...(kit.googleFontsUrl ? { googleFontsUrl: kit.googleFontsUrl } : {}),
    },
    colors: {
      ...(result.template.colors || {}),
      primary: kit.primaryColor,
      secondary: kit.secondaryColor,
      accent: kit.accentColor,
      background: kit.backgroundColor,
      text: kit.textColor,
    },
    style: {
      ...(result.template.style || {}),
      headingStyle: kit.headingStyle,
    },
  };
  return result;
}

/** Whether a config's branding is exactly the kit's (the publish gate's
 * drift check). Hex comparison is case-insensitive and width-normalized. */
export function brandingMatchesKit(config: TenantSiteConfig, kit: BrandKit): boolean {
  const branding = config.branding;
  if (!branding) return false;
  const same = (a: string | undefined, b: string) => normalizeHex(a) === normalizeHex(b);
  return (
    same(branding.primaryColor, kit.primaryColor) &&
    same(branding.accentColor, kit.accentColor) &&
    same(branding.backgroundColor, kit.backgroundColor) &&
    same(branding.textColor, kit.textColor)
  );
}
