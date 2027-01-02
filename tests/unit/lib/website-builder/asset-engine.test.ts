import { describe, expect, it, vi } from 'vitest';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';
import {
  applyBrandKit,
  brandingMatchesKit,
  resolveBrandKit,
  type BrandKit,
} from '@/lib/website-builder/asset-engine/brand-kit';
import { assignLayouts } from '@/lib/website-builder/asset-engine/layout-library';
import {
  resolveSitePictures,
  type PicturePipelineDeps,
} from '@/lib/website-builder/asset-engine/picture-pipeline';
import { runAssetEngine } from '@/lib/website-builder/asset-engine';
import { validateAssetEngineProvenance } from '@/lib/website-builder/asset-engine/gate';
import { correctLeakedPictures } from '@/lib/website-builder/asset-engine/correction';
import { PLATFORM_BRAND_CARD } from '@/lib/website-builder/asset-engine/platform-library';
import { collectSiteImages, runPublishQa } from '@/lib/website-builder/publish-qa';

/**
 * The builder asset engine (Dec 25, 2026): brand kit required, layouts
 * from the library, pictures through the pipeline with provenance, and
 * a publish gate that verifies all three. Paul McIntosh's production
 * kit is the worked example throughout.
 */

const PAUL_KIT = {
  primaryColor: '#102B3F',
  secondaryColor: '#7D5F2C',
  accentColor: '#CAA96C',
  backgroundColor: '#FBF8F1',
  textColor: '#162C3B',
};

function baseConfig(overrides: Partial<TenantSiteConfig> = {}): TenantSiteConfig {
  return {
    template: { id: 'tenant-premium-v1', name: 'Executive Luxury' },
    branding: {
      primaryColor: '#3498db', secondaryColor: '#2ecc71', accentColor: '#f1c40f',
      backgroundColor: '#ecf0f1', textColor: '#17251c', logoText: 'Test Biz',
    },
    homepage: { heroTitle: 'T', heroSubtitle: 'S', heroCtaText: 'Go', features: [] },
    programs: [],
    navigation: [{ label: 'Home', href: '/' }],
    footer: { description: 'Test Biz' },
    pages: [
      {
        id: 'home', slug: '/', title: 'Home',
        sections: [
          { id: 'hero-1', type: 'hero', content: { title: 'Welcome', text: 'Hello.', imageBrief: 'Barber cutting hair in a barbershop, haircut in progress' } },
          { id: 'rich-1', type: 'rich_text', content: { title: 'Story', body: 'Text.', imageBrief: 'Welding metal with bright sparks in a workshop' } },
          { id: 'rich-2', type: 'rich_text', content: { title: 'Craft', body: 'More text.' } },
          { id: 'cta-1', type: 'cta', content: { title: 'Visit', imageBrief: 'Abstract brand texture backdrop' } },
        ],
      },
      {
        id: 'about', slug: '/about', title: 'About',
        sections: [
          { id: 'hero-2', type: 'hero', content: { title: 'About us', text: 'Hello.', imageBrief: 'Barbershop interior with chairs and mirrors' } },
          {
            id: 'team-1', type: 'team',
            content: { title: 'Team', items: [{ name: 'Paul McIntosh', role: 'Executive Director' }, { name: 'Sam Rivera', role: 'Master Barber' }] },
          },
        ],
      },
    ],
    ...overrides,
  };
}

const OWN_PAUL = 'https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/gallery/paul-mcintosh.jpg';

function fakeDeps(overrides: Partial<PicturePipelineDeps> = {}): PicturePipelineDeps {
  return {
    brandKit: null as unknown as BrandKit,
    listOwnAssets: async () => [{ url: OWN_PAUL, name: 'paul-mcintosh.jpg' }],
    searchLicensed: async () => [{
      provider: 'pexels', providerItemId: '42',
      title: 'Astronaut repairing a satellite in orbit above Earth',
      itemUrl: 'https://www.pexels.com/photo/42',
      license: { provider: 'pexels', itemId: '42' },
    }],
    storeLicensed: async (candidate) => ({
      url: `https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/engine/pexels-${candidate.providerItemId}.jpg`,
    }),
    storeGenerated: async () => ({
      url: 'https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/engine/graphic-cta.svg',
    }),
    ...overrides,
  };
}

async function paulKit(): Promise<BrandKit> {
  const existing = baseConfig({
    branding: { ...PAUL_KIT, logoText: 'PAUL MCINTOSH', tagline: 'Building People.' },
    template: {
      id: 'tenant-premium-v1', name: 'Executive Editorial',
      fonts: { heading: 'Georgia', body: 'Inter' },
    },
  });
  const resolution = resolveBrandKit({ businessName: 'Paul McIntosh', existingConfig: existing });
  if (!resolution.ok) throw new Error('expected kit');
  return resolution.kit;
}

describe('brand kit resolution', () => {
  it('blocks with the ask when nothing supplies a brand', () => {
    const resolution = resolveBrandKit({ businessName: 'New Biz' });
    expect(resolution.ok).toBe(false);
    if (!resolution.ok) expect(resolution.missing.length).toBeGreaterThan(0);
  });

  it('never treats the scaffold palette as an existing kit', () => {
    const resolution = resolveBrandKit({ businessName: 'New Biz', existingConfig: baseConfig() });
    expect(resolution.ok).toBe(false);
  });

  it('preserves an existing real identity — Paul’s navy and gold', async () => {
    const kit = await paulKit();
    expect(kit.primaryColor).toBe('#102b3f');
    expect(kit.accentColor).toBe('#caa96c');
    expect(kit.backgroundColor).toBe('#fbf8f1');
    expect(kit.headingFont).toBe('Georgia');
    expect(kit.bodyFont).toBe('Inter');
    expect(kit.logoText).toBe('PAUL MCINTOSH');
    expect(kit.source).toBe('existing-site');
  });

  it('takes a deliberate design choice as the brand decision', () => {
    const resolution = resolveBrandKit({
      businessName: 'New Biz',
      designChosen: true,
      designPreferences: { template: 'executive', layout: 'split', density: 'comfortable', speaker: 'warm', narration: true, imageStyle: 'customer' },
    });
    expect(resolution.ok).toBe(true);
    if (resolution.ok) {
      expect(resolution.kit.primaryColor).toBe('#123729');
      expect(resolution.kit.source).toBe('design-picker');
    }
  });

  it('lets colors the customer typed override the picker palette', () => {
    const resolution = resolveBrandKit({
      businessName: 'New Biz',
      designChosen: true,
      designPreferences: { template: 'executive', layout: 'split', density: 'comfortable', speaker: 'warm', narration: true, imageStyle: 'customer' },
      answers: { brand: 'Our colors are navy #102B3F, gold #CAA96C on paper #FBF8F1' },
    });
    expect(resolution.ok).toBe(true);
    if (resolution.ok) {
      expect(resolution.kit.primaryColor).toBe('#102b3f');
      expect(resolution.kit.accentColor).toBe('#caa96c');
      expect(resolution.kit.source).toBe('owner-supplied');
    }
  });

  it('applies the kit at full strength and detects drift', async () => {
    const kit = await paulKit();
    const applied = applyBrandKit(baseConfig(), kit);
    expect(applied.branding.primaryColor).toBe('#102b3f');
    expect(applied.branding.accentColor).toBe('#caa96c');
    expect(applied.template.fonts?.heading).toBe('Georgia');
    expect(brandingMatchesKit(applied, kit)).toBe(true);
    const drifted = structuredClone(applied);
    drifted.branding.primaryColor = '#3498db';
    expect(brandingMatchesKit(drifted, kit)).toBe(false);
  });
});

describe('layout library', () => {
  it('dresses every section from the library and alternates editorial splits', () => {
    const { config, pageTemplates } = assignLayouts(baseConfig());
    const home = config.pages![0];
    const layoutIds = home.sections.map((section) => section.settings?.layoutId);
    expect(layoutIds.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
    const rich = home.sections.filter((section) => section.type === 'rich_text');
    expect(rich[0].settings?.imagePosition).toBe('right');
    expect(rich[1].settings?.imagePosition).toBe('left');
    expect(pageTemplates['/']).toBeTruthy();
    expect(pageTemplates['/about']).toBe('page-about');
  });

  it('never opens consecutive pages with the identical hero treatment', () => {
    const config = baseConfig();
    config.pages![1].sections[0].type = 'hero';
    const { config: dressed } = assignLayouts(config);
    const heroes = dressed.pages!.map((page) => page.sections.find((s) => s.type === 'hero')?.settings?.layoutId);
    expect(heroes[0]).toBeTruthy();
    expect(heroes[1]).toBeTruthy();
    expect(heroes[0]).not.toBe(heroes[1]);
  });
});

describe('picture pipeline', () => {
  it('resolves tiers in order and records provenance', async () => {
    const kit = await paulKit();
    const deps = fakeDeps({ brandKit: kit });
    const { config, ledger, substitutions } = await resolveSitePictures(baseConfig(), deps);

    const byPlacement = new Map(ledger.map((entry) => [`${entry.page}:${entry.placement}`, entry]));
    // Home hero: the owned library's barber photography (3 shared terms).
    expect(byPlacement.get('/:hero')?.source).toBe('platform-library');
    // Welding editorial: library welding photograph. (The second
    // editorial section also carries a split picture now — it arrives
    // unbriefed and resolves through its derived brief — so this
    // asserts on the welding section's own ledger entry.)
    expect(ledger.find((entry) => entry.sectionId === 'rich-1')?.source).toBe('platform-library');
    // CTA backdrop: nothing photographic matched, so brand artwork fills
    // the decorative slot — and is recorded as generated, never as a photo.
    expect(byPlacement.get('/:background')?.source).toBe('generated-graphic');
    // Team: Paul's own uploaded portrait resolves; Sam has no upload and
    // the slot is left empty — cleared, logged, and blocking nothing.
    const team = config.pages![1].sections.find((section) => section.id === 'team-1');
    const items = team!.content.items as Array<Record<string, unknown>>;
    expect(items[0].image).toBe(OWN_PAUL);
    expect(items[1].image).toBe('');
    expect(substitutions.some((entry) => entry.placement === 'team' && entry.action === 'cleared')).toBe(true);
    // About hero presents the business on its About page: own photos
    // only, and no own upload matches — cleared and logged, never filled.
    expect(substitutions.some((entry) => entry.page === '/about' && entry.placement === 'hero' && entry.action === 'cleared')).toBe(true);
    // The share image is the site's own resolved hero.
    expect(config.homepage.heroImage).toBe(byPlacement.get('/:hero')?.url);
    expect(ledger.some((entry) => entry.placement === 'share')).toBe(true);
  });

  it('uses the licensed channel when neither own photos nor the library match', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'hero-1', type: 'hero', content: { title: 'Orbit Works', imageBrief: 'Astronaut repairing a satellite in orbit' } }],
    }];
    const { ledger, substitutions } = await resolveSitePictures(config, fakeDeps({ brandKit: kit, listOwnAssets: async () => [] }));
    expect(substitutions).toHaveLength(0);
    expect(ledger[0].source).toBe('pexels');
    expect(ledger[0].license).toMatchObject({ provider: 'pexels' });
    expect(ledger[0].url).toContain('/engine/pexels-42.jpg');
  });

  it('generates the picture instead of searching when creation is wired (generate-on-miss, Dec 29 2026)', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'hero-1', type: 'hero', content: { title: 'Orbit Works', imageBrief: 'Astronaut repairing a satellite in orbit' } }],
    }];
    const searchLicensed = vi.fn(async () => [{
      provider: 'pexels' as const, providerItemId: '42',
      title: 'Astronaut repairing a satellite in orbit above Earth',
      itemUrl: 'https://www.pexels.com/photo/42',
      license: { provider: 'pexels', itemId: '42' },
    }]);
    const storeCreated = vi.fn(async () => ({
      url: 'https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/engine/created-hero-hero-1.png',
    }));
    const { ledger, substitutions } = await resolveSitePictures(config, fakeDeps({
      brandKit: kit, listOwnAssets: async () => [], searchLicensed, storeCreated,
    }));
    expect(substitutions).toHaveLength(0);
    expect(storeCreated).toHaveBeenCalledTimes(1);
    expect(searchLicensed).not.toHaveBeenCalled();
    expect(ledger[0].source).toBe('ai-generated');
    expect(ledger[0].url).toContain('/engine/created-hero-hero-1.png');
  });

  it('falls back to the licensed channel only when creation itself fails, and names the failure', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'hero-1', type: 'hero', content: { title: 'Orbit Works', imageBrief: 'Astronaut repairing a satellite in orbit' } }],
    }];
    const storeCreated = vi.fn(async () => { throw new Error('ASSET_ENGINE_IMAGE_GENERATION_NOT_COVERED'); });
    const { ledger } = await resolveSitePictures(config, fakeDeps({
      brandKit: kit, listOwnAssets: async () => [], storeCreated,
    }));
    expect(storeCreated).toHaveBeenCalledTimes(1);
    expect(ledger[0].source).toBe('pexels');
    expect(ledger[0].url).toContain('/engine/pexels-42.jpg');
  });

  it('treats a pre-filled pool picture as no picture and re-resolves it', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    const hero = config.pages![0].sections[0];
    hero.content.image = '/images/heroes/pool/stranger-laptop.webp';
    const { config: resolved } = await resolveSitePictures(config, fakeDeps({ brandKit: kit }));
    const placed = resolved.pages![0].sections[0].content.image as string;
    expect(placed).not.toContain('/images/heroes/');
    expect(placed).toContain('/images/beauty/barber-hero.webp');
  });

  it('never consults stock for a people-presenting slot', async () => {
    const kit = await paulKit();
    const searchLicensed = vi.fn(async () => []);
    const config = baseConfig();
    config.pages = [{
      id: 'about', slug: '/about', title: 'About',
      sections: [{ id: 'team-1', type: 'team', content: { title: 'Team', items: [{ name: 'Sam Rivera', role: 'Barber' }] } }],
    }];
    const { substitutions } = await resolveSitePictures(config, fakeDeps({ brandKit: kit, listOwnAssets: async () => [], searchLicensed }));
    expect(substitutions).toHaveLength(1);
    expect(substitutions[0].action).toBe('cleared');
    expect(searchLicensed).not.toHaveBeenCalled();
  });

  it('always fills a photographic slot — artwork, then the brand card — and logs the fill', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'hero-1', type: 'hero', content: { title: 'Flux Works', imageBrief: 'Quantum flux capacitor diagram etching' } }],
    }];
    const noLicensed = { listOwnAssets: async () => [], searchLicensed: async () => [] };
    const withArtwork = await resolveSitePictures(config, fakeDeps({ brandKit: kit, ...noLicensed }));
    expect(withArtwork.config.pages![0].sections[0].content.image).toContain('/engine/graphic-');
    expect(withArtwork.substitutions.some((entry) => entry.action === 'filled')).toBe(true);

    const noStorage = await resolveSitePictures(config, fakeDeps({
      brandKit: kit, ...noLicensed,
      storeGenerated: async () => { throw new Error('no target site'); },
    }));
    expect(noStorage.config.pages![0].sections[0].content.image).toBe(PLATFORM_BRAND_CARD);
    expect(noStorage.substitutions.some((entry) => entry.action === 'filled' && entry.to === PLATFORM_BRAND_CARD)).toBe(true);
  });
});

describe('publish gate provenance rules', () => {
  async function engineSite() {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages![1].sections = config.pages![1].sections.filter((section) => section.type === 'hero');
    config.pages![1].sections[0].content.imageBrief = 'Barbershop interior with chairs and mirrors';
    config.pages![1].sections[0].content.image = '/images/beauty/barber-hero.webp';
    const deps = fakeDeps({ brandKit: kit });
    const { config: built, record } = await runAssetEngine(config, kit, deps);
    return { built, record, kit };
  }

  it('passes a site the engine actually built', async () => {
    const { built } = await engineSite();
    expect(validateAssetEngineProvenance(built)).toEqual([]);
  });

  it('blocks branding drift away from the kit', async () => {
    const { built } = await engineSite();
    built.branding.primaryColor = '#3498db';
    const issues = validateAssetEngineProvenance(built);
    expect(issues.some((issue) => issue.code === 'brand_kit_mismatch')).toBe(true);
  });

  it('blocks a section with no library layout', async () => {
    const { built } = await engineSite();
    delete built.pages![0].sections[0].settings!.layoutId;
    const issues = validateAssetEngineProvenance(built);
    expect(issues.some((issue) => issue.code === 'layout_missing')).toBe(true);
  });

  it('never blocks over a picture — pool and unrecorded pictures pass the gate and are cured by substitution', async () => {
    const { built } = await engineSite();
    built.pages![0].sections[0].content.image = '/images/heroes/pool/stranger.webp';
    expect(validateAssetEngineProvenance(built).filter((issue) => issue.code.includes('picture') || issue.code.includes('image'))).toEqual([]);
    const { substitutions } = correctLeakedPictures(built, {});
    expect(substitutions.some((entry) => entry.action === 'substituted' && entry.from.includes('/images/heroes/'))).toBe(true);
    expect(built.pages![0].sections[0].content.image).not.toContain('/images/heroes/');
  });

  it('leaves non-engine sites to the standing rules alone', () => {
    const plain = baseConfig();
    expect(validateAssetEngineProvenance(plain)).toEqual([]);
  });

  it('flows through runPublishQa as blocking errors', async () => {
    const { built } = await engineSite();
    built.branding.primaryColor = '#3498db';
    const result = await runPublishQa(built, {}, { probeDimensions: false });
    expect(result.errors.some((issue) => issue.code === 'brand_kit_mismatch')).toBe(true);
  });
});

describe('picture cure — substitution, never a block', () => {
  it('substitutes another business’s partner photo with the right owned picture and logs it', () => {
    const config = baseConfig();
    const hero = config.pages![0].sections[0];
    hero.content.image = '/images/partners/salon-saloon/team-sign.webp';
    const { substitutions } = correctLeakedPictures(config, {});
    expect(hero.content.image).toBe('/images/beauty/barber-hero.webp');
    expect(substitutions).toHaveLength(1);
    expect(substitutions[0].action).toBe('substituted');
    const logged = config.meta?.pictureSubstitutions as Array<{ from: string }> | undefined;
    expect(logged?.some((entry) => entry.from.includes('salon-saloon'))).toBe(true);
  });

  it('substitutes a cross-tenant upload and falls back to the platform brand card', () => {
    const config = baseConfig();
    const hero = config.pages![0].sections[0];
    hero.content.imageBrief = 'Quantum flux capacitor diagram etching';
    hero.content.image = 'https://proj.supabase.co/storage/v1/object/public/website-assets/u9/w9/gallery/theirs.jpg';
    const { substitutions } = correctLeakedPictures(config, { websiteId: 'w1', ownerUserId: 'u1' });
    expect(hero.content.image).toBe(PLATFORM_BRAND_CARD);
    expect(substitutions[0].reason).toContain('different website');
  });

  it('clears a leaked team photo instead of substituting a stranger', () => {
    const config = baseConfig();
    const team = config.pages![1].sections.find((section) => section.id === 'team-1');
    const items = team!.content.items as Array<Record<string, unknown>>;
    items[0].image = '/images/partners/salon-saloon/paul-lookalike.webp';
    const { substitutions } = correctLeakedPictures(config, {});
    expect(items[0].image).toBe('');
    expect(substitutions.some((entry) => entry.placement === 'team' && entry.action === 'cleared')).toBe(true);
  });

  it('never touches a clean picture', () => {
    const config = baseConfig();
    const hero = config.pages![0].sections[0];
    hero.content.image = 'https://proj.supabase.co/storage/v1/object/public/website-assets/u1/w1/gallery/ours.jpg';
    const { substitutions } = correctLeakedPictures(config, { websiteId: 'w1', ownerUserId: 'u1' });
    expect(substitutions).toEqual([]);
    expect(hero.content.image).toContain('ours.jpg');
  });
});

describe('pipeline matching quality (proof-driven fixes)', () => {
  it('matches trade briefs to platform photography through stemming and trade vocabulary', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'gal-1', type: 'gallery', content: { title: 'Recent work', imageBrief: 'Kitchen remodeling and bathroom repairs in a family home', items: [{ title: 'Kitchen remodel' }] } }],
    }];
    const { config: resolved, ledger } = await resolveSitePictures(config, fakeDeps({ brandKit: kit, listOwnAssets: async () => [], searchLicensed: async () => [] }));
    const items = resolved.pages![0].sections[0].content.items as Array<Record<string, unknown>>;
    expect(items[0].image).toContain('building-tech');
    expect(ledger.some((entry) => entry.source === 'platform-library')).toBe(true);
  });

  it('derives a brief for an unbriefed hero from its own titles so the slot still resolves', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.branding.logoText = 'HARBOR & PINE HOME REPAIR';
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'hero-1', type: 'hero', content: { title: 'Indianapolis home repair and handyman work' } }],
    }];
    const { config: resolved, ledger } = await resolveSitePictures(config, fakeDeps({ brandKit: kit, listOwnAssets: async () => [], searchLicensed: async () => [] }));
    expect(resolved.pages![0].sections[0].content.image).toBeTruthy();
    expect(ledger.some((entry) => entry.placement === 'hero')).toBe(true);
  });

it('matches the library on the business trade word alone for a derived brief', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.branding.logoText = 'EMERSON & COLE BARBER CO';
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'hero-1', type: 'hero', content: { title: 'Emerson & Cole Barber Co.' } }],
    }];
    const { config: resolved, ledger } = await resolveSitePictures(config, fakeDeps({ brandKit: kit, listOwnAssets: async () => [], searchLicensed: async () => [] }));
    expect(resolved.pages![0].sections[0].content.image).toContain('barber');
    expect(ledger.find((entry) => entry.placement === 'hero')?.source).toBe('platform-library');
  });

  it('never creates two identical brand-card items in one gallery', async () => {
    const kit = await paulKit();
    const config = baseConfig();
    config.pages = [{
      id: 'home', slug: '/', title: 'Home',
      sections: [{ id: 'gal-1', type: 'gallery', content: { title: 'Work', imageBrief: 'Quantum flux capacitor diagram etching' } }],
    }];
    const { config: resolved, substitutions } = await resolveSitePictures(config, fakeDeps({
      brandKit: kit, listOwnAssets: async () => [], searchLicensed: async () => [],
      storeGenerated: async () => { throw new Error('no target site'); },
    }));
    const items = (resolved.pages![0].sections[0].content.items || []) as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0].image).toBe(PLATFORM_BRAND_CARD);
    expect(substitutions.filter((entry) => entry.action === 'cleared')).toHaveLength(3);
  });
});
