import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { PRIVATE_ROUTE_PREFIXES, PUBLIC_SITE_ORIGIN } from '@/lib/navigation/public-route-registry';
import { isSupersonicHost, SUPERSONIC_ORIGIN } from '@/lib/tax-software/supersonic-discovery';

export default async function robots(): Promise<MetadataRoute.Robots> {
  // Supersonic Fast Cash's own domain serves its own robots policy,
  // pointing crawlers at its own sitemap (prepared asset, Dec 23, 2026).
  const host = (await headers()).get('host');
  if (isSupersonicHost(host)) {
    return {
      rules: [
        {
          userAgent: '*',
          allow: '/',
          disallow: [...PRIVATE_ROUTE_PREFIXES],
        },
        { userAgent: 'GPTBot', allow: '/' },
        { userAgent: 'ChatGPT-User', allow: '/' },
        { userAgent: 'ClaudeBot', allow: '/' },
        { userAgent: 'PerplexityBot', allow: '/' },
        { userAgent: 'Google-Extended', allow: '/' },
        { userAgent: 'Bingbot', allow: '/' },
      ],
      sitemap: [`${SUPERSONIC_ORIGIN}/sitemap.xml`],
      host: SUPERSONIC_ORIGIN,
    };
  }
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [...PRIVATE_ROUTE_PREFIXES],
      },
      {
        userAgent: 'OAI-SearchBot',
        allow: '/',
        disallow: [...PRIVATE_ROUTE_PREFIXES],
      },
    ],
    sitemap: [`${PUBLIC_SITE_ORIGIN}/sitemap.xml`, `${PUBLIC_SITE_ORIGIN}/image-sitemap.xml`],
    host: PUBLIC_SITE_ORIGIN,
  };
}
