import { describe, expect, it } from 'vitest';
import {
  bestSlugCorrection,
  compactSlug,
  dynamicProgramSlug,
  isExactPublishedSlug,
  programCorrectionTarget,
  slugSimilarity,
  tenantPageCorrection,
  tenantPageVerdict,
} from '@/lib/routing/existence-gate';
import type { PublishedTenantSite } from '@/lib/tenant/site-types';

function fakeSite(subdomain: string, slugs: string[]): PublishedTenantSite {
  return {
    id: 'site-1',
    subdomain,
    siteName: 'Example',
    organizationId: null,
    parisEnabled: false,
    config: {
      pages: slugs.map((slug, index) => ({
        id: `page-${index}`,
        slug,
        title: slug,
        sections: [],
      })),
    },
  } as unknown as PublishedTenantSite;
}

describe('existence gate — tenant pages', () => {
  it('confirms a miss when the site does not load', () => {
    expect(tenantPageVerdict(null, 'sites', '/')).toBe('missing');
    expect(tenantPageVerdict(null, 'tenant-site', '/about')).toBe('missing');
  });

  it('serves published pages and misses junk slugs under a live site', () => {
    const site = fakeSite('legacy83', ['/', '/about', '/contact']);
    expect(tenantPageVerdict(site, 'sites', '')).toBe('exists');
    expect(tenantPageVerdict(site, 'sites', '/about')).toBe('exists');
    expect(tenantPageVerdict(site, 'tenant-site', '/contact')).toBe('exists');
    expect(tenantPageVerdict(site, 'sites', '/zzz-junk')).toBe('missing');
    expect(tenantPageVerdict(site, 'tenant-site', '/zzz-junk')).toBe('missing');
  });

  it('counts Meri catalog product pages only in the /sites renderer', () => {
    const meri = fakeSite('meri-gold-round', ['/', '/shop']);
    // The builder never carried this product page; the /sites renderer
    // synthesizes it from the canonical catalog, the tenant-site
    // renderer does not.
    expect(tenantPageVerdict(meri, 'sites', '/products/sip-and-shrink-tea-set')).toBe('exists');
    expect(tenantPageVerdict(meri, 'tenant-site', '/products/sip-and-shrink-tea-set')).toBe('missing');
    // A non-Meri site never synthesizes catalog pages.
    const other = fakeSite('legacy83', ['/', '/shop']);
    expect(tenantPageVerdict(other, 'sites', '/products/sip-and-shrink-tea-set')).toBe('missing');
  });
});

describe('existence gate — program pages', () => {
  it('gates only the exact dynamic program page', () => {
    expect(dynamicProgramSlug('/programs/zzz-junk')).toBe('zzz-junk');
    expect(dynamicProgramSlug('/programs/zzz-junk/')).toBe('zzz-junk');
    // Subroutes keep their own behavior (apply redirects unconditionally).
    expect(dynamicProgramSlug('/programs/zzz-junk/apply')).toBeNull();
    expect(dynamicProgramSlug('/programs')).toBeNull();
    expect(dynamicProgramSlug('/about')).toBeNull();
  });

  it('never gates coded program segments', () => {
    for (const slug of ['cna', 'qma', 'barber-apprenticeship', 'healthcare-training', 'catalog']) {
      expect(dynamicProgramSlug(`/programs/${slug}`)).toBeNull();
    }
    // The retired true-404 rewrite target is gone: the path is now an
    // ordinary dynamic slug, judged by the loader and corrected like
    // any other wrong program address.
    expect(dynamicProgramSlug('/programs/true-404')).toBe('true-404');
  });
});

describe('address correction — slug similarity', () => {
  it('compacts separators away', () => {
    expect(compactSlug('Legacy-83_Business')).toBe('legacy83business');
    expect(slugSimilarity('legacy-83', 'legacy83')).toBe(1);
  });

  it('corrects separator, typo and truncation variants of a real slug', () => {
    const sites = ['legacy83', 'elizabeth-l-greene', 'meri-gold-round', 'paul'];
    expect(bestSlugCorrection('legacy-83', sites)).toBe('legacy83');
    expect(bestSlugCorrection('ellizabeth-l-greene', sites)).toBe('elizabeth-l-greene');
    expect(bestSlugCorrection('legac83', sites)).toBe('legacy83');
    // Truncated address: one compact form contains the other.
    expect(bestSlugCorrection('meri-gold', sites)).toBe('meri-gold-round');
  });

  it('refuses gibberish and ambiguous near-ties', () => {
    const sites = ['legacy83', 'elizabeth-l-greene', 'meri-gold-round', 'paul'];
    expect(bestSlugCorrection('verify-trial-path', sites)).toBeNull();
    expect(bestSlugCorrection('zzz-junk', sites)).toBeNull();
    expect(bestSlugCorrection('ab1', ['ab2', 'ab3'])).toBeNull();
  });

  it('corrects a mistyped custom domain to the registered one', () => {
    const hosts = ['legacy83business.com', 'supersonicfastcash.org'];
    expect(bestSlugCorrection('legacy83business.co', hosts)).toBe('legacy83business.com');
    expect(bestSlugCorrection('totally-random-host.com', hosts)).toBeNull();
  });
});

describe('address correction — tenant pages', () => {
  it('corrects a mistyped page slug to the real page of the same site', () => {
    const site = fakeSite('legacy83', ['/', '/about', '/contact']);
    expect(tenantPageCorrection(site, 'sites', '/abut')).toBe('/about');
    expect(tenantPageCorrection(site, 'tenant-site', '/contac')).toBe('/contact');
  });

  it('sends a page with no real counterpart to the site home', () => {
    const site = fakeSite('legacy83', ['/', '/about', '/contact']);
    expect(tenantPageCorrection(site, 'sites', '/zzz-junk')).toBe('/');
  });

  it('leaves existing pages untouched and does not correct a missing site', () => {
    const site = fakeSite('legacy83', ['/', '/about', '/contact']);
    expect(tenantPageCorrection(site, 'sites', '/about')).toBeNull();
    expect(tenantPageCorrection(site, 'sites', '/')).toBeNull();
    expect(tenantPageCorrection(null, 'sites', '/about')).toBeNull();
  });
});

describe('existence gate — published address is never corrected away', () => {
  // Regression: paul.elevateforhumanity.org, Dec 28, 2026. Paul's site
  // was published (a website_publications row for 'paul'), but the
  // published-site loader refused it because the site owner's
  // website-builder entitlement sat on a different one of his
  // accounts. resolveTenantCorrection then "corrected" his live
  // address to the platform home. The guard: an exact published slug
  // fails open — no correction — when the loader refuses it.
  const published = ['legacy83', 'paul', 'meri-gold-round', 'joininvicta'];

  it('recognizes an exact published slug, case- and whitespace-insensitively', () => {
    expect(isExactPublishedSlug('paul', published)).toBe(true);
    expect(isExactPublishedSlug('PAUL', published)).toBe(true);
    expect(isExactPublishedSlug(' paul ', published)).toBe(true);
    expect(isExactPublishedSlug('legacy83', published)).toBe(true);
  });

  it('does not treat a typo, truncation or unknown slug as published', () => {
    expect(isExactPublishedSlug('paull', published)).toBe(false);
    expect(isExactPublishedSlug('pau', published)).toBe(false);
    expect(isExactPublishedSlug('zzz-nonexistent', published)).toBe(false);
    expect(isExactPublishedSlug('', published)).toBe(false);
  });
});

describe('address correction — programs', () => {
  const candidates = ['medical-assistant', 'phlebotomy', 'dental-assistant', 'medical-billing', 'cna'];

  it('corrects a mistyped program slug to the real program', () => {
    expect(programCorrectionTarget('medical-assitant', candidates)).toBe('medical-assistant');
    expect(programCorrectionTarget('phlebotmy', candidates)).toBe('phlebotomy');
  });

  it('returns null for gibberish so the caller lands on the programs index', () => {
    expect(programCorrectionTarget('zzz-junk', candidates)).toBeNull();
  });
});
