import { describe, expect, it } from 'vitest';
import {
  dynamicProgramSlug,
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

  it('serves published pages and 404s junk slugs under a live site', () => {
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

  it('never gates coded program segments or the rewrite target', () => {
    for (const slug of ['cna', 'qma', 'barber-apprenticeship', 'healthcare-training', 'catalog', 'true-404']) {
      expect(dynamicProgramSlug(`/programs/${slug}`)).toBeNull();
    }
  });
});
