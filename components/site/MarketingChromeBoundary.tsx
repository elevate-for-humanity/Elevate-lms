'use client';

import { usePathname } from 'next/navigation';
import PublicPathwayLinks from '@/components/marketing/PublicPathwayLinks';
import { RouteTransition } from '@/components/site/RouteTransition';
import '@/styles/marketing-mobile-density.css';

const OPERATIONAL_PREFIXES = ['/case-manager', '/workforce-board', '/provider'] as const;
const STANDALONE_BRAND_PREFIXES = [
  '/meri-gold-round',
  '/merigoldround',
  '/sites',
  '/apps/invicta/play',
  '/tax',
  '/tax-software',
] as const;

function matchesPrefix(pathname: string, prefixes: readonly string[]) {
  const clean = pathname.split('?')[0] || '/';
  return prefixes.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

/**
 * Marketing owns several authenticated workspaces for deployment reasons, but
 * those pages must render as operational software rather than public-site
 * content. Route classification is intentionally client-side so the Marketing
 * root layout remains safe for static prerendering.
 */
export function MarketingChromeBoundary({
  children,
  header,
  footer,
  paris,
  storeOnly = false,
}: {
  children: React.ReactNode;
  header: React.ReactNode;
  footer: React.ReactNode;
  paris: React.ReactNode;
  storeOnly?: boolean;
}) {
  const pathname = usePathname() || '/';
  const operational = matchesPrefix(pathname, OPERATIONAL_PREFIXES);
  const standaloneBrand = matchesPrefix(pathname, STANDALONE_BRAND_PREFIXES)
    || /^\/apps\/website-builder\/edit\/[^/]+\/preview(?:\/|$)/.test(pathname);

  if (operational || standaloneBrand) {
    return (
      <div id="main-content" tabIndex={-1} className="min-h-dvh focus:outline-none">
        {children}
      </div>
    );
  }

  return (
    <>
      {header}
      <div id="main-content" tabIndex={-1} className="site-main focus:outline-none">
        <RouteTransition>
          {children}
          {!storeOnly ? <PublicPathwayLinks /> : null}
        </RouteTransition>
      </div>
      {footer}
      {!storeOnly && !pathname.startsWith('/store') ? paris : null}
    </>
  );
}
