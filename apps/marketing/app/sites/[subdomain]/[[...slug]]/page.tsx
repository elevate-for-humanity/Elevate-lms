import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { PublicTenantComposableSite } from '@/components/tenant/PublicTenantComposableSite';
import { TenantAnalytics } from '@/components/tenant/TenantSiteClientOps';
import { loadPublishedSiteBySubdomain } from '@/lib/tenant/load-published-site';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';
import { meriCatalogProductForHref } from '@/lib/tenant/meri-gold-round-catalog';
import type { PublishedTenantSite } from '@/lib/tenant/site-types';

/**
 * The Meri-Gold-Round canonical catalog adds products the website builder
 * never carried (the tea box & bag sets, the glucomannan companion, the 10 mL
 * oil). Their product detail routes resolve here with a synthesized page so
 * the storefront can render the product detail; builder pages always win.
 */
function withMeriCatalogPage(site: PublishedTenantSite, path: string): PublishedTenantSite {
  if (site.subdomain !== 'meri-gold-round') return site;
  if (site.config.pages?.some((page) => page.slug === path)) return site;
  const product = meriCatalogProductForHref(path);
  if (!product) return site;
  const page = {
    id: `meri-catalog${path}`,
    slug: path,
    title: product.name,
    showInNavigation: false,
    sections: [],
  };
  return {
    ...site,
    config: { ...site.config, pages: [...(site.config.pages || []), page] },
  };
}

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ subdomain: string; slug?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { subdomain, slug: segments } = await params;
  const loaded = await loadPublishedSiteBySubdomain(subdomain);
  if (!loaded) return { title: 'Site not found' };
  const path = normalizePageSlug('/' + (segments?.join('/') ?? ''));
  const site = withMeriCatalogPage(loaded, path);
  const config = ensureComposableSiteConfig(site.config);
  const page = config.pages?.find((candidate) => candidate.slug === path);
  const title = page?.seo?.title || (path === '/' ? config.seo?.title : page?.title) || site.siteName;
  const description = page?.seo?.description || config.seo?.description;
  const hero = page?.sections.find((section) => section.type === 'hero');
  const heroImage = typeof hero?.content.image === 'string' && hero.content.image ? hero.content.image : config.homepage.heroImage;
  // Self-referential canonical on the serving host. Tenant pages used to
  // declare no canonical at all, so the same site served here and on its
  // own domain reached Google as duplicate content with no user-selected
  // canonical (Search Console, Dec 24, 2026).
  const host = ((await headers()).get('host') ?? '').split(',')[0].trim();
  const canonical = `https://${host}/sites/${subdomain}${path === '/' ? '' : path}`;
  // Favicon ownership (owner order, Dec 28, 2026): a tenant's tab icon is
  // the tenant's OWN logo where it has one — never another brand's mark.
  // joininvicta carries the Invicta icon set (the same set its webmanifest
  // and the /apps/invicta pages declare); a tenant with a branding logo
  // uses that logo; a tenant with neither inherits the platform root
  // layout's Elevate logo icons, the builder's existing fallback pattern.
  const branding = site.config.branding;
  const icons =
    subdomain === 'joininvicta'
      ? {
          icon: [
            { url: '/icons/invicta/favicon-48.png', sizes: '48x48', type: 'image/png' },
            { url: '/icons/invicta/favicon-32.png', sizes: '32x32', type: 'image/png' },
            { url: '/icons/invicta/favicon.ico', sizes: '16x16 32x32 48x48' },
            { url: '/icons/invicta/icon-192.png', sizes: '192x192', type: 'image/png' },
          ],
          apple: [{ url: '/icons/invicta/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
        }
      : branding?.logoImage
        ? {
            icon: [{ url: branding.logoImage }],
            apple: [{ url: branding.logoImage }],
          }
        : undefined;
  return {
    title,
    description,
    alternates: { canonical },
    icons,
    keywords: page?.seo?.keywords?.length ? page.seo.keywords : config.seo?.keywords,
    // A page can declare itself out of the index (legal documents and
    // similar): reachable by link, never a search result.
    robots: page?.seo?.noindex ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: { title, description, type: 'website', images: heroImage ? [{ url: heroImage }] : undefined },
    // Tenant pages must never inherit the platform root layout's default
    // share image. Use this site's own hero image, or no image at all.
    twitter: { card: heroImage ? 'summary_large_image' : 'summary', images: heroImage ? [heroImage] : undefined },
  };
}

export default async function PublicWebsiteBuilderSite({ params }: Props) {
  const { subdomain, slug: segments } = await params;
  const loaded = await loadPublishedSiteBySubdomain(subdomain);
  if (!loaded) notFound();
  const normalizedPath = normalizePageSlug('/' + (segments?.join('/') ?? ''));
  const site = withMeriCatalogPage(loaded, normalizedPath);
  const config = ensureComposableSiteConfig(site.config);
  if (!config.pages?.some((page) => page.slug === normalizedPath)) notFound();

  return (
    <>
      <TenantAnalytics pathname={normalizedPath} />
      <PublicTenantComposableSite site={{ ...site, config }} pathname={normalizedPath} basePath={`/sites/${subdomain}`} />
    </>
  );
}
