import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  classifyImageSource,
  collectSiteImages,
  findCrossTenantAssets,
  runPublishQa,
  type PublishCorrection,
} from '@/lib/website-builder/publish-qa';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import type { TenantSiteConfig, TenantSitePage } from '@/lib/tenant/site-types';

/**
 * PROOF — the publish gate auto-corrects pictures (owner correction,
 * Dec 25, 2026: "Don't block pictures, I didn't want that. Just leaked
 * pictures."). Runs the REAL production configs the blocking gate was
 * proven against: Paul McIntosh's pre-fix config (which the old gate
 * blocked with six named errors) and his rebuilt config (which passed
 * it), plus a planted cross-tenant reference.
 */

const USER = 'efe101d6-e673-41ab-ad46-cd0084bca20a';
const SITE = '589aa9ec-8584-479a-a5f6-c8f3adf2bb95';
const CTX = { websiteId: SITE, ownerUserId: USER };

const loadFixture = (name: string): TenantSiteConfig =>
  JSON.parse(readFileSync(join(process.cwd(), 'tests/unit/lib/website-builder/fixtures', name), 'utf8')) as TenantSiteConfig;

const codes = (corrections: PublishCorrection[]) => corrections.map((entry) => entry.code);

/** No picture in the config belongs to another website or another business. */
function expectNoForeignPictures(config: TenantSiteConfig) {
  for (const ref of collectSiteImages(config)) {
    const source = classifyImageSource(ref.url);
    if (source.kind === 'site-asset') {
      expect(source.websiteId, `foreign upload leaked: ${ref.url}`).toBe(SITE);
      expect(source.userId, `foreign owner leaked: ${ref.url}`).toBe(USER);
    }
    expect(source.kind, `partner picture leaked: ${ref.url}`).not.toBe('partner');
  }
  expect(findCrossTenantAssets(config, CTX)).toEqual([]);
}

describe('PROOF — Paul’s pre-fix config now publishes, cured and logged', () => {
  it('publishes with corrections applied + logged and zero foreign pictures', async () => {
    const fixture = loadFixture('paul-prefix.json');
    const untouched = JSON.stringify(fixture);

    const result = await runPublishQa(fixture, CTX, { probeDimensions: false });

    // The gate never mutates the caller's config; the corrected copy is
    // what the verdict judges and what publish saves.
    expect(JSON.stringify(fixture)).toBe(untouched);

    // It publishes: no errors at all — and in particular no picture
    // blocks. Every defect the old gate blocked on was cured or, for
    // the two provenance rules, honestly auto-fixed from the record.
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.corrections.length).toBeGreaterThan(0);
    expect(result.corrections.every((entry) => entry.action !== 'noted')).toBe(true);

    // The missing hero/share picture was filled from his own assets.
    expect(codes(result.corrections)).toContain('premium_missing_hero_image');
    const heroFill = result.corrections.find((entry) => entry.code === 'premium_missing_hero_image');
    expect(heroFill?.action).toBe('filled');
    expect(result.config.homepage?.heroImage).toContain(`website-assets/${USER}/${SITE}/`);

    // Both empty galleries were cured (their own section picture
    // promoted into the gallery; the /services gallery also took one
    // of his own pictures as its second frame).
    const galleryCures = result.corrections.filter((entry) => entry.code === 'gallery_without_images');
    expect(galleryCures).toHaveLength(3);
    expect(galleryCures.every((entry) => entry.action === 'filled')).toBe(true);
    expect(galleryCures.filter((entry) => entry.to.includes('/heroes/'))).toHaveLength(2);

    // Note what did NOT need curing: the site started broadly bare
    // (/about and /services picture-less), but the gallery cure alone
    // lifted it past the broadly-bare threshold — /services renders
    // its promoted picture, so the one remaining text-first page
    // (/about) is the tolerated editorial case and is left exactly
    // as it is, precisely as the standing rule treats it.
    expect(codes(result.corrections)).not.toContain('premium_pages_without_images');

    // The un-chosen scaffold palette was restored from the design the
    // build was actually generated under (Executive Luxury), and the
    // choice recorded.
    expect(codes(result.corrections)).toContain('branding_default_palette');
    expect(result.config.branding?.primaryColor).toBe('#123729');
    expect(result.config.branding?.backgroundColor).toBe('#fffdf7');
    expect(result.config.meta?.brandingExplicit).toBe(true);

    // The headshot in the wide editorial frame got the designed
    // portrait treatment declared instead of a block.
    expect(codes(result.corrections)).toContain('headshot_in_editorial_frame');
    const split = result.config.pages?.[0].sections.find((section) => section.id === '589aa9ec-rich' || section.type === 'rich_text');
    expect(split?.settings?.imageFit).toBe('cover');

    // Zero foreign pictures in the result, and the cure is on the
    // site's own record.
    expectNoForeignPictures(result.config);
    const ledger = result.config.meta?.pictureSubstitutions as Array<Record<string, unknown>> | undefined;
    expect(Array.isArray(ledger)).toBe(true);
    expect(ledger?.some((entry) => entry.code === 'premium_missing_hero_image')).toBe(true);
    expect(ledger?.length).toBe(result.corrections.length);
  });
});

describe('PROOF — Paul’s rebuilt config publishes unchanged', () => {
  it('passes with zero corrections and a byte-identical config', async () => {
    const fixture = loadFixture('paul-rebuilt.json');
    const result = await runPublishQa(fixture, CTX, { probeDimensions: false });
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.corrections).toEqual([]);
    expect(JSON.stringify(result.config)).toBe(JSON.stringify(fixture));
  });
});

describe('PROOF — a planted cross-tenant reference is substituted, not blocked', () => {
  it('cures a foreign upload in the hero and a partner photo as the share image', async () => {
    const fixture = loadFixture('paul-rebuilt.json');
    const foreign = `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/website-assets/${USER}/another-site-id/hero/x.jpg`;
    const partner = '/images/partners/salon-saloon/team-sign.webp';
    const home = fixture.pages![0];
    (home.sections[0].content as Record<string, unknown>).image = foreign;
    fixture.homepage = { ...fixture.homepage, heroImage: partner };

    const result = await runPublishQa(fixture, CTX, { probeDimensions: false });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    const heroCure = result.corrections.find((entry) => entry.code === 'cross_tenant_asset');
    expect(heroCure?.from).toBe(foreign);
    expect(heroCure?.action).toBe('substituted');
    expect(heroCure?.to).not.toBe(foreign);
    const shareCure = result.corrections.find((entry) => entry.code === 'partner_image_not_owned');
    expect(shareCure?.from).toBe(partner);
    expect(shareCure?.action).toBe('substituted');
    // The share image is now one of his own pictures (his own upload).
    expect(result.config.homepage?.heroImage).toBe(shareCure?.to);
    expect(result.config.homepage?.heroImage).toContain(`website-assets/${USER}/${SITE}/`);
    expectNoForeignPictures(result.config);
  });
});

describe('PROOF — the cure’s fallbacks', () => {
  function bareConfig(): TenantSiteConfig {
    const base = buildDefaultSiteConfig({ organizationName: 'Acme Training' });
    const page = (slug: string, sections: TenantSitePage['sections']): TenantSitePage =>
      ({ id: `p-${slug}`, slug, title: slug === '/' ? 'Home' : slug.slice(1), showInNavigation: true, sections });
    const hero = { id: 'hero', type: 'hero' as const, visible: true, content: { title: 'Welcome', text: 'Real copy.', buttonText: 'Start', buttonHref: '/about' }, settings: { layout: 'split' } };
    const cta = { id: 'cta', type: 'cta' as const, visible: true, content: { title: 'Next step', text: 'Talk to us.', buttonText: 'Apply', buttonHref: '/services' }, settings: {} };
    return {
      ...base,
      branding: {
        logoText: 'Acme Training', tagline: '',
        primaryColor: '#123729', secondaryColor: '#9d783a', accentColor: '#9d783a',
        backgroundColor: '#fffdf7', textColor: '#17251c',
      },
      meta: { ...base.meta, designQuality: 'premium', generatedBy: 'paris-autonomous-website-builder' },
      pages: [page('/', [hero, cta])],
    };
  }

  it('fills a missing hero/share picture with the platform brand card when the site has no pictures of its own', async () => {
    const result = await runPublishQa(bareConfig(), CTX, { probeDimensions: false });
    const fill = result.corrections.find((entry) => entry.code === 'premium_missing_hero_image');
    expect(fill?.action).toBe('filled');
    expect(fill?.to).toBe('/images/Elevate_for_Humanity_logo_81bf0fab.jpg');
    expect(result.config.homepage?.heroImage).toBe('/images/Elevate_for_Humanity_logo_81bf0fab.jpg');
    // No picture issue survives as a blocking error.
    expect(result.errors.map((issue) => issue.code)).not.toContain('premium_missing_hero_image');
    expect(result.errors.map((issue) => issue.code)).not.toContain('premium_pages_without_images');
  });

  it('fills bare pages from the site’s own pictures when a generated site is broadly bare', async () => {
    const config = bareConfig();
    const own = `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/website-assets/${USER}/${SITE}/hero/home.jpg`;
    const heroWith = (image: string) => ({
      id: 'hero', type: 'hero' as const, visible: true,
      content: { title: 'Welcome', text: 'Real copy.', buttonText: 'Start', buttonHref: '/about', image },
      settings: { layout: 'split' },
    });
    const heroBare = () => ({
      id: 'hero', type: 'hero' as const, visible: true,
      content: { title: 'Welcome', text: 'Real copy.', buttonText: 'Start', buttonHref: '/about' },
      settings: { layout: 'split' },
    });
    const ctaSection = { id: 'cta', type: 'cta' as const, visible: true, content: { title: 'Next step', text: 'Talk to us.', buttonText: 'Apply', buttonHref: '/services' }, settings: {} };
    const mkPage = (slug: string, sections: TenantSitePage['sections']): TenantSitePage =>
      ({ id: `p-${slug}`, slug, title: slug === '/' ? 'Home' : slug.slice(1), showInNavigation: true, sections });
    config.pages = [
      mkPage('/', [heroWith(own), ctaSection]),
      mkPage('/about', [heroBare(), ctaSection]),
      mkPage('/services', [heroBare(), ctaSection]),
    ];
    const result = await runPublishQa(config, CTX, { probeDimensions: false });
    const fills = result.corrections.filter((entry) => entry.code === 'premium_pages_without_images');
    expect(fills.map((entry) => entry.page).sort()).toEqual(['/about', '/services']);
    expect(fills.every((entry) => entry.action === 'filled' && entry.to === own)).toBe(true);
    expect(result.errors.map((issue) => issue.code)).not.toContain('premium_pages_without_images');
  });

  it('replaces stock captioned as the business’s own people instead of blocking', async () => {
    const config = bareConfig();
    const stock = 'https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/images/images/heroes/training-provider-1.webp';
    config.pages![0].sections.push({
      id: 'g1', type: 'gallery', visible: true,
      content: { title: 'In action', items: [{ image: stock, imageAlt: 'Our students in the workshop' }] },
      settings: {},
    });
    const result = await runPublishQa(config, CTX, { probeDimensions: false });
    const cure = result.corrections.find((entry) => entry.code === 'stock_presented_as_own_people');
    expect(cure).toBeDefined();
    expect(cure?.from).toBe(stock);
    expect(cure?.to).not.toBe(stock);
    const gallery = result.config.pages![0].sections.find((section) => section.id === 'g1');
    const items = (gallery?.content?.items || []) as Array<Record<string, unknown>>;
    expect(items.some((item) => item.image === stock)).toBe(false);
    expect(result.errors.map((issue) => issue.code)).not.toContain('stock_presented_as_own_people');
  });
});

describe('PROOF — a picture’s size findings are noted, never a publish block (hard-gate audit, Dec 29, 2026)', () => {
  it('converts an unverifiable image size to a noted correction and keeps every dimension finding out of the blocking errors', async () => {
    const base = buildDefaultSiteConfig({ organizationName: 'Acme Training' });
    const own = `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/website-assets/${USER}/${SITE}/hero/does-not-exist.jpg`;
    const page = (slug: string, sections: TenantSitePage['sections']): TenantSitePage =>
      ({ id: `p-${slug}`, slug, title: slug === '/' ? 'Home' : slug.slice(1), showInNavigation: true, sections });
    const hero = { id: 'hero', type: 'hero' as const, visible: true, content: { title: 'Welcome', text: 'Real copy.', buttonText: 'Start', buttonHref: '/about', image: own }, settings: { layout: 'split' } };
    const cta = { id: 'cta', type: 'cta' as const, visible: true, content: { title: 'Next step', text: 'Talk to us.', buttonText: 'Apply', buttonHref: '/services' }, settings: {} };
    const config: TenantSiteConfig = {
      ...base,
      branding: {
        logoText: 'Acme Training', tagline: '',
        primaryColor: '#123729', secondaryColor: '#9d783a', accentColor: '#9d783a',
        backgroundColor: '#fffdf7', textColor: '#17251c',
      },
      meta: { ...base.meta, designQuality: 'premium', generatedBy: 'paris-autonomous-website-builder' },
      pages: [page('/', [hero, cta])],
    };

    // Dimensions probed (the runPublishQa default): the own-upload URL
    // does not resolve to a readable image, so the size probe cannot
    // verify it and validatePublishDimensions reports the finding.
    const result = await runPublishQa(config, CTX);

    // The finding is on the record as a noted correction…
    const noted = result.corrections.find((entry) => entry.code === 'image_size_unverified');
    expect(noted?.action).toBe('noted');
    // …and no dimension finding survives as a blocking error: a publish
    // is never blocked over a picture, including its size or shape.
    const errorCodes = result.errors.map((issue) => issue.code);
    expect(errorCodes).not.toContain('image_size_unverified');
    expect(errorCodes).not.toContain('image_orientation_mismatch');
    expect(errorCodes).not.toContain('image_too_small_for_frame');
  });
});
