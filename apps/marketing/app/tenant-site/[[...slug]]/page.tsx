import { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { PublicTenantComposableSite } from '@/components/tenant/PublicTenantComposableSite';
import { TenantAnalytics } from '@/components/tenant/TenantSiteClientOps';
import { getTenantSlugFromHeaders } from '@/lib/tenant/get-tenant-slug';
import { loadPublishedSiteBySubdomain } from '@/lib/tenant/load-published-site';
import { ensureComposableSiteConfig, normalizePageSlug } from '@/lib/tenant/site-composition';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug?: string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const tenantSlug = await getTenantSlugFromHeaders();
  if (!tenantSlug) return { title: 'Site' };
  const site = await loadPublishedSiteBySubdomain(tenantSlug);
  if (!site) return { title: 'Site not found' };
  const { slug: segments } = await params;
  const path = normalizePageSlug('/' + (segments?.join('/') ?? ''));
  const config = ensureComposableSiteConfig(site.config);
  const page = config.pages?.find((candidate) => candidate.slug === path);
  const title = page?.seo?.title || (path === '/' ? config.seo?.title : page?.title) || site.siteName;
  const description = page?.seo?.description || config.seo?.description;
  const hero = page?.sections.find((section) => section.type === 'hero');
  const heroImage = typeof hero?.content.image === 'string' && hero.content.image ? hero.content.image : config.homepage.heroImage;
  // Self-referential canonical on the serving host (the site's own
  // subdomain or custom domain). Tenant pages used to declare no
  // canonical at all, so the same site served here and at its
  // /sites/<subdomain> platform path reached Google as duplicate
  // content with no user-selected canonical (Search Console,
  // Dec 24, 2026).
  const host = ((await headers()).get('host') ?? '').split(',')[0].trim();
  const canonical = `https://${host}${path === '/' ? '' : path}`;
  // Icon ownership, parity with the /sites/<subdomain> renderer: the
  // Invicta tenant declares its phoenix set (the same set its manifest
  // and the /apps/invicta pages declare); a tenant with a branding logo
  // uses that logo; a tenant with neither inherits the platform root
  // layout's Elevate logo icons, the builder's existing fallback
  // pattern. Without this, tenant pages on custom domains inherited the
  // platform emblem even when the tenant owns a logo or the phoenix.
  const branding = site.config.branding;
  const icons =
    site.subdomain === 'joininvicta'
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
    // Legacy 83's published titles are the client's own, exactly as her
    // review site carries them — the platform root layout's title template
    // must not append the platform name to them.
    title: site.subdomain === 'legacy83' ? { absolute: title } : title,
    description,
    alternates: { canonical },
    icons,
    keywords: page?.seo?.keywords?.length ? page.seo.keywords : config.seo?.keywords,
    // Parity with the /sites/<subdomain> renderer: a page the owner
    // marked noindex in the builder stays out of the index on every
    // host. This renderer used to force index/follow for every page.
    robots: page?.seo?.noindex ? { index: false, follow: true } : { index: true, follow: true },
    // Each tenant surface installs as its own app (defect D-9): the
    // tenant-scoped manifest route builds the manifest from this site's
    // own name, colors, and icons instead of the platform's.
    manifest: '/tenant.webmanifest',
    openGraph: { title, description, type: 'website', images: heroImage ? [{ url: heroImage }] : undefined },
    // Tenant pages must never inherit the platform root layout's default
    // share image. Use this site's own hero image, or no image at all.
    twitter: { card: heroImage ? 'summary_large_image' : 'summary', images: heroImage ? [heroImage] : undefined },
  };
}

export default async function TenantSitePage({ params }: Props) {
  const tenantSlug = await getTenantSlugFromHeaders();
  if (!tenantSlug) notFound();
  const site = await loadPublishedSiteBySubdomain(tenantSlug);
  if (!site) notFound();
  const { slug: segments } = await params;
  const normalizedPath = normalizePageSlug('/' + (segments?.join('/') ?? ''));
  const config = ensureComposableSiteConfig(site.config);
  if (!config.pages?.some((page) => page.slug === normalizedPath)) notFound();

  return (
    <>
      <TenantAnalytics pathname={normalizedPath} />
      <PublicTenantComposableSite site={{ ...site, config }} pathname={normalizedPath} />
    </>
  );
}
