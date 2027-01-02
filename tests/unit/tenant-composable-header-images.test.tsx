import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { PublicTenantComposableSite } from '@/components/tenant/PublicTenantComposableSite';
import { TenantPreviewProvider } from '@/components/tenant/TenantPreviewContext';
import { buildDefaultSiteConfig, mergeSiteConfig } from '@/lib/tenant/default-site-config';
import { ensureComposableSiteConfig } from '@/lib/tenant/site-composition';
import type { TenantSiteConfig } from '@/lib/tenant/site-types';

// A tenant with a long business name, a logo image and a contact page: the
// phone header must give the brand its own row instead of truncating the
// name into the logo, and below-the-fold card photography must not compete
// with the hero on first paint.
function longNamedSite() {
  const base = buildDefaultSiteConfig({ organizationName: 'Center of Destiny, Inc.' });
  const config = ensureComposableSiteConfig(mergeSiteConfig(base, {
    branding: { logoText: 'Center of Destiny, Inc.', logoImage: 'https://example.test/logo.png' },
    meta: { headerCtaText: 'Contact us' },
    pages: [{
      id: 'page_home', slug: '/', title: 'Home', navLabel: 'Home', showInNavigation: true,
      sections: [
        { id: 'hero', type: 'hero', visible: true, content: { title: 'How can we help today?', image: 'https://example.test/hero.jpg' }, settings: {} },
        {
          id: 'cards', type: 'features', visible: true,
          content: {
            title: 'Who needs support?',
            items: [
              { title: 'Single mothers', description: 'Ask about food and diapers.', image: 'https://example.test/card-a.jpg', href: '/contact', buttonText: 'EmpowerHER' },
              { title: 'Veterans', description: 'Get help with paperwork.', image: 'https://example.test/card-b.jpg', href: '/contact', buttonText: 'ValorPath' },
            ],
          },
          settings: {},
        },
      ],
    }, {
      id: 'page_contact', slug: '/contact', title: 'Contact', navLabel: 'Contact', showInNavigation: true,
      sections: [{ id: 'form', type: 'contact_form', visible: true, content: { title: 'Send a message' }, settings: {} }],
    }],
  } as Partial<TenantSiteConfig>));
  return { id: 'site-long-name', subdomain: '', siteName: 'Center of Destiny, Inc.', organizationId: null, config, parisEnabled: false };
}

it('gives the brand its own phone row and keeps the header CTA intact', () => {
  const { container } = render(
    <TenantPreviewProvider websiteId="site-long-name" readOnly>
      <PublicTenantComposableSite site={longNamedSite()} pathname="/" basePath="" />
    </TenantPreviewProvider>,
  );
  const header = container.querySelector('header');
  const brand = header?.querySelector(':scope > div > a');
  expect(brand?.className).toContain('max-sm:flex-[1_0_min(100%,16rem)]');
  const cta = [...(header?.querySelectorAll('a') || [])].find((a) => a.textContent?.trim() === 'Contact us');
  expect(cta).toBeTruthy();
  expect(cta?.className).toContain('whitespace-nowrap');
  expect(cta?.className).toContain('shrink-0');
  expect(cta?.className).toContain('max-sm:ml-auto');
});

it('lazy-loads card photography below the fold but never the hero image', () => {
  const { container } = render(
    <TenantPreviewProvider websiteId="site-long-name" readOnly>
      <PublicTenantComposableSite site={longNamedSite()} pathname="/" basePath="" />
    </TenantPreviewProvider>,
  );
  const cardImages = [...container.querySelectorAll('.tenant-card-grid img')];
  expect(cardImages.length).toBe(2);
  for (const img of cardImages) {
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
  }
  const heroImage = container.querySelector('.tenant-hero img');
  expect(heroImage).toBeTruthy();
  expect(heroImage?.getAttribute('loading')).not.toBe('lazy');
});
