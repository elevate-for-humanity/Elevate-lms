import { describe, it, expect } from 'vitest';
import {
  checkAssetSelectable,
  classifyImageSource,
  collectSiteImages,
  findCrossTenantAssets,
  isStockPoolImage,
  parseImageSize,
  validatePublishDimensions,
  validatePublishQuality,
} from '@/lib/website-builder/publish-qa';
import { buildDefaultSiteConfig } from '@/lib/tenant/default-site-config';
import { validateSiteConfig } from '@/lib/tenant/site-validation';
import { buildHubSiteConfig } from '@/lib/hub-operator/hub-site';
import type { TenantSiteConfig, TenantSitePage } from '@/lib/tenant/site-types';

const USER = 'efe101d6-e673-41ab-ad46-cd0084bca20a';
const SITE = '589aa9ec-8584-479a-a5f6-c8f3adf2bb95';
const CTX = { websiteId: SITE, ownerUserId: USER };
const own = (name: string) => `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/website-assets/${USER}/${SITE}/hero/${name}`;
const platform = (name: string) => `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/images/images/heroes/${name}`;

function page(slug: string, sections: TenantSitePage['sections']): TenantSitePage {
  return { id: `p-${slug}`, slug, title: slug === '/' ? 'Home' : slug.slice(1), showInNavigation: true, sections };
}
function hero(image?: string) {
  return { id: `hero`, type: 'hero' as const, visible: true, content: { title: 'Welcome', text: 'Real copy.', buttonText: 'Start', buttonHref: '/about', ...(image ? { image } : {}) }, settings: { layout: 'split' } };
}
function cta() {
  return { id: `cta`, type: 'cta' as const, visible: true, content: { title: 'Next step', text: 'Talk to us.', buttonText: 'Apply', buttonHref: '/services' }, settings: {} };
}

/** A generated premium site that satisfies every rule. */
function cleanConfig(): TenantSiteConfig {
  const base = buildDefaultSiteConfig({ organizationName: 'Acme Training' });
  return {
    ...base,
    branding: {
      logoText: 'Acme Training', tagline: '',
      primaryColor: '#123729', secondaryColor: '#9d783a', accentColor: '#9d783a',
      backgroundColor: '#fffdf7', textColor: '#17251c',
    },
    meta: { ...base.meta, designQuality: 'premium', generatedBy: 'paris-autonomous-website-builder', designDirection: 'executive' },
    pages: [
      page('/', [
        hero(own('a.jpg')),
        { id: 's2', type: 'features', visible: true, content: { title: 'Programs', items: [{ title: 'CNA', description: 'Care training.' }] }, settings: {} },
        { id: 's3', type: 'gallery', visible: true, content: { title: 'In action', items: [{ image: own('b.jpg') }, { image: platform('training-provider-1.webp') }] }, settings: {} },
        cta(),
      ]),
      page('/about', [
        hero(own('e.jpg')),
        { id: 'a2', type: 'rich_text', visible: true, content: { title: 'Our story', text: 'Founded here.', image: own('c.jpg'), imageAlt: 'Students collaborating in a bright classroom' }, settings: { layout: 'split', imagePosition: 'right' } },
        cta(),
      ]),
      page('/services', [
        hero(own('d.jpg')),
        { id: 'v2', type: 'services', visible: true, content: { title: 'Services', items: [{ title: 'Mentoring', description: 'One on one.', href: '/services' }] }, settings: {} },
        cta(),
      ]),
    ],
  };
}

const codes = (config: TenantSiteConfig, ctx = CTX) => validatePublishQuality(config, ctx).map((issue) => issue.code);

describe('classifyImageSource', () => {
  it('reads ownership out of website-assets paths', () => {
    expect(classifyImageSource(own('a.jpg'))).toEqual({ kind: 'site-asset', userId: USER, websiteId: SITE });
  });
  it('recognizes partner library paths on any host form', () => {
    expect(classifyImageSource('/images/partners/salon-saloon/team-sign.webp')).toEqual({ kind: 'partner', slug: 'salon-saloon' });
    expect(classifyImageSource('https://www.elevateforhumanity.org/images/partners/salon-saloon/team-sign.webp')).toEqual({ kind: 'partner', slug: 'salon-saloon' });
  });
  it('treats platform buckets and platform-host paths as platform imagery', () => {
    expect(classifyImageSource(platform('x.webp')).kind).toBe('platform');
    expect(classifyImageSource('https://www.elevateforhumanity.org/images/invicta/phoenix-mark.png').kind).toBe('platform');
    expect(classifyImageSource('/images/courses/prestige-barbering.webp').kind).toBe('relative');
  });
  it('treats other hosts as external', () => {
    expect(classifyImageSource('https://cdn.example.com/photo.jpg').kind).toBe('external');
  });
});

describe('validatePublishQuality — clean site', () => {
  it('passes a compliant generated premium site', () => {
    expect(validatePublishQuality(cleanConfig(), CTX)).toEqual([]);
  });
  it('does not apply to non-builder-standard configs', () => {
    const config = cleanConfig();
    config.meta = { ...config.meta, designQuality: 'simple', generatedBy: undefined };
    config.branding = { ...config.branding, primaryColor: '#3498db', secondaryColor: '#2ecc71', accentColor: '#f1c40f', backgroundColor: '#ecf0f1' };
    expect(validatePublishQuality(config, CTX)).toEqual([]);
  });
});

describe('validatePublishQuality — the Dec 25 Paul defects, reproduced', () => {
  function paulConfig(): TenantSiteConfig {
    const base = buildDefaultSiteConfig({ organizationName: 'Paul McIntosh' });
    return {
      ...base,
      branding: {
        logoText: 'Y&M Productions Academy', tagline: 'Building People.',
        primaryColor: '#3498db', secondaryColor: '#2ecc71', accentColor: '#f1c40f',
        backgroundColor: '#ecf0f1', textColor: '#333',
      },
      meta: { ...base.meta, designQuality: 'premium', generatedBy: 'paris-autonomous-website-builder', designDirection: 'executive', source: 'default-site-config' },
      pages: [
        page('/', [
          hero(),
          { id: 'p2', type: 'rich_text', visible: true, content: { title: 'About Paul McIntosh', text: 'A dedicated leader.', image: own('204fcbcb.jpg'), imageAlt: 'Paul McIntosh standing confidently in front of a classroom', imageBrief: 'A professional headshot of Paul McIntosh with a warm smile, emphasizing his leadership and approachability.' }, settings: { layout: 'split', imagePosition: 'right' } },
          { id: 'p3', type: 'features', visible: true, content: { title: 'Key Programs & Services', items: [{ title: 'Career Training Programs', description: 'Tailored training.' }] }, settings: {} },
          { id: 'p4', type: 'gallery', visible: true, content: { title: 'Student Work & Program Highlights', image: platform('student-catalog.webp'), imageAlt: 'A montage of student projects' }, settings: {} },
          cta(),
        ]),
        page('/about', [
          hero(),
          { id: 'a2', type: 'rich_text', visible: true, content: { title: 'Our Story', text: 'Dedicated his career.' }, settings: { layout: 'split', imagePosition: 'right' } },
          cta(),
        ]),
        page('/services', [
          hero(),
          { id: 'v2', type: 'gallery', visible: true, content: { title: 'In Action', image: platform('training-provider-1.webp'), imageAlt: 'Students and instructors working together' }, settings: {} },
          cta(),
        ]),
      ],
    };
  }

  it('blocks the scaffold palette nobody chose', () => {
    expect(codes(paulConfig())).toContain('branding_default_palette');
  });
  it('blocks the missing hero image (the Salon Saloon share-image fallback)', () => {
    expect(codes(paulConfig())).toContain('premium_missing_hero_image');
  });
  it('blocks the broadly picture-less generated site, naming the bare pages', () => {
    // /about has no image at all; /services' only "image" sits in a gallery
    // section's content, which the renderer never displays. Only the home
    // page carries a rendered photo, so most of the site is bare.
    const issues = validatePublishQuality(paulConfig(), CTX).filter((issue) => issue.code === 'premium_pages_without_images');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('/about');
    expect(issues[0].message).toContain('/services');
  });
  it('allows a deliberate text-first page when most pages are photographed', () => {
    const config = cleanConfig();
    config.pages!.push(page('/recruiting', [hero(), cta()]));
    expect(codes(config)).not.toContain('premium_pages_without_images');
  });
  it('blocks galleries that render as empty grids', () => {
    const issues = validatePublishQuality(paulConfig(), CTX).filter((issue) => issue.code === 'gallery_without_images');
    expect(issues).toHaveLength(2);
  });
  it('blocks the headshot blown up in a wide editorial frame', () => {
    expect(codes(paulConfig())).toContain('headshot_in_editorial_frame');
  });
  it('passes once the defects are fixed', () => {
    const fixed = paulConfig();
    fixed.branding = { ...fixed.branding, primaryColor: '#123729', secondaryColor: '#9d783a', accentColor: '#9d783a', backgroundColor: '#fffdf7', textColor: '#17251c' };
    const home = fixed.pages![0];
    (home.sections[0].content as Record<string, unknown>).image = own('hero-landscape.jpg');
    (home.sections[1].content as Record<string, unknown>).imageBrief = 'Paul McIntosh speaking with students in the Hub atrium';
    (home.sections[1].content as Record<string, unknown>).imageAlt = 'Paul McIntosh speaking with students in the Hub atrium';
    (home.sections[3].content as Record<string, unknown>).items = [{ image: platform('student-catalog.webp') }, { image: own('gallery-2.jpg') }];
    const about = fixed.pages![1];
    (about.sections[1].content as Record<string, unknown>).image = own('about.jpg');
    const services = fixed.pages![2];
    (services.sections[1].content as Record<string, unknown>).items = [{ image: platform('training-provider-1.webp') }, { image: own('services-2.jpg') }];
    expect(validatePublishQuality(fixed, CTX)).toEqual([]);
  });
});

describe('validatePublishQuality — operator-built hub site (regression)', () => {
  it('passes the Prestige Elevation Hub site, whose own partner photos are declared', () => {
    const config = buildHubSiteConfig({ operatorEmail: 'paul@example.com', operatorPhone: null });
    expect(validatePublishQuality(config, {})).toEqual([]);
    const structural = validateSiteConfig(config, { forPublication: true });
    expect(structural.errors.map((issue) => issue.code)).not.toContain('cross_tenant_partner_image');
  });
});

describe('validatePublishQuality — ownership rules', () => {
  it('blocks an uploaded asset that belongs to another website', () => {
    const config = cleanConfig();
    const foreign = `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/website-assets/${USER}/another-site-id/hero/x.jpg`;
    (config.pages![0].sections[0].content as Record<string, unknown>).image = foreign;
    expect(codes(config)).toContain('cross_tenant_asset');
  });
  it('blocks another business’s partner photo in section imagery (site-validation rule)', () => {
    const config = cleanConfig();
    (config.pages![0].sections[0].content as Record<string, unknown>).image = '/images/partners/salon-saloon/team-sign.webp';
    const blocked = validateSiteConfig(config, { forPublication: true });
    expect(blocked.errors.map((issue) => issue.code)).toContain('cross_tenant_partner_image');
    config.meta = { ...config.meta, partnerSlug: 'salon-saloon' };
    const allowed = validateSiteConfig(config, { forPublication: true });
    expect(allowed.errors.map((issue) => issue.code)).not.toContain('cross_tenant_partner_image');
  });
  it('blocks another business’s partner photo in non-section imagery (publish-qa rule)', () => {
    const config = cleanConfig();
    config.homepage = { ...config.homepage, heroImage: '/images/partners/salon-saloon/team-sign.webp' };
    expect(codes(config)).toContain('partner_image_not_owned');
    config.meta = { ...config.meta, partnerSlug: 'salon-saloon' };
    expect(codes(config)).not.toContain('partner_image_not_owned');
  });
  it('blocks hotlinked editorial imagery but not product catalog imagery', () => {
    const config = cleanConfig();
    (config.pages![0].sections[0].content as Record<string, unknown>).image = 'https://cdn.example.com/hero.jpg';
    expect(codes(config)).toContain('external_image_host');
    const shop = cleanConfig();
    shop.products = [{ name: 'Tea', href: '/shop/tea', image: 'https://cdn.shopify.com/tea.jpg' }];
    expect(codes(shop)).not.toContain('external_image_host');
  });
  it('blocks a shared-library photo standing in for a named team member', () => {
    const config = cleanConfig();
    config.pages![1].sections.push({ id: 'team', type: 'team', visible: true, content: { title: 'Team', items: [{ name: 'Pat', role: 'Lead', image: 'https://www.elevateforhumanity.org/images/people/pat.webp' }] }, settings: {} });
    expect(codes(config)).toContain('team_image_not_owned');
  });
});

describe('validatePublishQuality — design rules', () => {
  it('blocks check marks in copy', () => {
    const config = cleanConfig();
    (config.pages![0].sections[1].content as Record<string, unknown>).items = [{ title: '✓ Career Training', description: 'Done for you.' }];
    expect(codes(config)).toContain('design_checkmark_glyph');
  });
  it('blocks per-section colored background blocks', () => {
    const config = cleanConfig();
    config.pages![0].sections[1].settings = { backgroundColor: '#123729' };
    expect(codes(config)).toContain('design_colored_block');
  });
  it('blocks badge clutter on card items', () => {
    const config = cleanConfig();
    (config.pages![0].sections[1].content as Record<string, unknown>).items = [{ title: 'CNA', description: 'Care.', badge: 'Popular' }];
    expect(codes(config)).toContain('design_badge_clutter');
  });
  it('blocks the same picture twice on one page', () => {
    const config = cleanConfig();
    (config.pages![0].sections[2].content as Record<string, unknown>).items = [{ image: own('a.jpg') }, { image: own('b.jpg') }];
    expect(codes(config)).toContain('duplicate_image_on_page');
  });
  it('collects only rendered images (a gallery content.image renders nothing)', () => {
    const refs = collectSiteImages(cleanConfig());
    expect(refs.filter((ref) => ref.placement === 'gallery')).toHaveLength(2);
  });
});

describe('parseImageSize', () => {
  it('parses PNG, GIF, WebP and JPEG headers', () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pv = new DataView(png.buffer);
    pv.setUint32(16, 1600); pv.setUint32(20, 900);
    expect(parseImageSize(png)).toEqual({ width: 1600, height: 900, format: 'png' });

    const gif = new Uint8Array(10);
    gif.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const gv = new DataView(gif.buffer);
    gv.setUint16(6, 480, true); gv.setUint16(8, 640, true);
    expect(parseImageSize(gif)).toEqual({ width: 480, height: 640, format: 'gif' });

    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
    webp[24] = 1919 & 0xff; webp[25] = (1919 >> 8) & 0xff; webp[26] = 0;
    webp[27] = 1079 & 0xff; webp[28] = (1079 >> 8) & 0xff; webp[29] = 0;
    expect(parseImageSize(webp)).toEqual({ width: 1920, height: 1080, format: 'webp' });

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0), 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x02, 0x80]);
    expect(parseImageSize(jpeg)).toEqual({ width: 640, height: 800, format: 'jpeg' });
  });
});

describe('validatePublishDimensions', () => {
  const probeReturning = (size: { width: number; height: number; format: string } | null) => async () => size;
  it('blocks a portrait photo stretched across a full-width backdrop', async () => {
    const config = cleanConfig();
    delete (config.pages![0].sections[0].content as Record<string, unknown>).image;
    (config.pages![0].sections[0].content as Record<string, unknown>).backdropImage = own('portrait.jpg');
    const issues = await validatePublishDimensions(config, probeReturning({ width: 700, height: 1000, format: 'jpeg' }));
    expect(issues.map((issue) => issue.code)).toContain('image_orientation_mismatch');
  });
  it('blocks a too-small hero image and passes a landscape one', async () => {
    const small = await validatePublishDimensions(cleanConfig(), probeReturning({ width: 500, height: 300, format: 'jpeg' }));
    expect(small.map((issue) => issue.code)).toContain('image_too_small_for_frame');
    const good = await validatePublishDimensions(cleanConfig(), probeReturning({ width: 1600, height: 1000, format: 'jpeg' }));
    expect(good).toEqual([]);
  });
  it('blocks an extreme portrait in a wide frame with no declared fit, and respects a declared portrait treatment', async () => {
    const byUrl = (portraitFor: string) => async (url: string) =>
      url.includes(portraitFor) ? { width: 600, height: 1200, format: 'jpeg' } : { width: 1600, height: 1000, format: 'jpeg' };
    const undeclared = await validatePublishDimensions(cleanConfig(), byUrl('a.jpg'));
    expect(undeclared.map((issue) => issue.code)).toContain('image_orientation_mismatch');
    const declared = cleanConfig();
    declared.pages![0].sections[0].settings = { layout: 'split', imageFit: 'cover' };
    const treated = await validatePublishDimensions(declared, byUrl('a.jpg'));
    expect(treated.map((issue) => issue.code)).not.toContain('image_orientation_mismatch');
  });
  it('names an unreadable image instead of waving it through', async () => {
    const issues = await validatePublishDimensions(cleanConfig(), probeReturning(null));
    expect(issues.map((issue) => issue.code)).toContain('image_size_unverified');
  });
});

describe('stock quarantine (owner order, Dec 25, 2026)', () => {
  it('recognizes the shared stock pool in both path shapes', () => {
    expect(isStockPoolImage(platform('student-catalog.webp'))).toBe(true);
    expect(isStockPoolImage('/images/heroes/training-provider-3.webp')).toBe(true);
    expect(isStockPoolImage('/images/people/paul-mcintosh.webp')).toBe(false);
    expect(isStockPoolImage(own('a.jpg'))).toBe(false);
  });
  it('blocks stock pool photography standing in for a named team member, by its own name', () => {
    const config = cleanConfig();
    config.pages![1].sections.push({ id: 'team', type: 'team', visible: true, content: { title: 'Team', items: [{ name: 'Pat', role: 'Lead', image: platform('student-catalog.webp') }] }, settings: {} });
    expect(codes(config)).toContain('stock_in_team_section');
    expect(codes(config)).not.toContain('team_image_not_owned');
  });
  it('blocks stock pool photography on the About page even with neutral copy', () => {
    const config = cleanConfig();
    (config.pages![1].sections[0].content as Record<string, unknown>).image = platform('training-provider-1.webp');
    expect(codes(config)).toContain('stock_on_about_page');
  });
  it('blocks stock captioned as the business’s own people or work', () => {
    const config = cleanConfig();
    const gallery = config.pages![0].sections.find((section) => section.type === 'gallery')!;
    (gallery.content as Record<string, unknown>).items = [
      { image: own('b.jpg') },
      { image: platform('training-provider-1.webp'), imageAlt: 'Our students in the workshop' },
    ];
    expect(codes(config)).toContain('stock_presented_as_own_people');
  });
  it('allows stock as generic atmosphere with neutral copy', () => {
    const config = cleanConfig();
    const gallery = config.pages![0].sections.find((section) => section.type === 'gallery')!;
    (gallery.content as Record<string, unknown>).items = [
      { image: own('b.jpg') },
      { image: platform('training-provider-1.webp'), imageAlt: 'A bright modern training space' },
    ];
    expect(codes(config)).not.toContain('stock_presented_as_own_people');
    expect(codes(config)).not.toContain('stock_on_about_page');
    expect(codes(config)).not.toContain('stock_in_team_section');
  });
});

describe('selection-time ownership (findCrossTenantAssets / checkAssetSelectable)', () => {
  const foreign = `https://cuxzzpsyufcewtmicszk.supabase.co/storage/v1/object/public/website-assets/${USER}/another-site-id/hero/x.jpg`;
  it('finds exactly the cross-tenant uploads in a config — the save-route guard', () => {
    const config = cleanConfig();
    expect(findCrossTenantAssets(config, CTX)).toEqual([]);
    (config.pages![0].sections[0].content as Record<string, unknown>).image = foreign;
    const found = findCrossTenantAssets(config, CTX);
    expect(found).toHaveLength(1);
    expect(found[0].code).toBe('cross_tenant_asset');
  });
  it('selectability follows the ownership contract', () => {
    expect(checkAssetSelectable(own('a.jpg'), CTX)).toEqual({ ok: true });
    expect(checkAssetSelectable(foreign, CTX).ok).toBe(false);
    expect(checkAssetSelectable('/images/partners/salon-saloon/team-sign.webp', CTX).ok).toBe(false);
    expect(checkAssetSelectable('/images/partners/salon-saloon/team-sign.webp', { ...CTX, partnerSlug: 'salon-saloon' })).toEqual({ ok: true });
    expect(checkAssetSelectable('/images/heroes/training-provider-1.webp', CTX)).toEqual({ ok: true });
    expect(checkAssetSelectable('https://cdn.example.com/x.jpg', CTX).ok).toBe(false);
  });
});

describe('fail-closed hero/share (no inheritance)', () => {
  it('blocks a generated site that lost its premium stamp and has no hero image', () => {
    const config = cleanConfig();
    config.meta = { ...config.meta, designQuality: 'simple' }; // generatedBy remains set
    delete (config.pages![0].sections[0].content as Record<string, unknown>).image;
    expect(codes(config)).toContain('premium_missing_hero_image');
  });
  it('blocks when the share image itself is another business’s partner photo', () => {
    const config = cleanConfig();
    config.homepage = { ...config.homepage, heroImage: '/images/partners/salon-saloon/team-sign.webp' };
    expect(codes(config)).toContain('partner_image_not_owned');
  });
});
