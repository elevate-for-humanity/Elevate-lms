'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import PublicPathwayLinks from '@/components/marketing/PublicPathwayLinks';
import VisitorCommercial from '@/components/marketing/VisitorCommercial';
import { RouteTransition } from '@/components/site/RouteTransition';
import { TENANT_HOST_CLASS, isTenantSiteHost } from '@/lib/tenant/tenant-host';
import '@/styles/marketing-mobile-density.css';

const OPERATIONAL_PREFIXES = ['/case-manager', '/workforce-board', '/provider'] as const;
const STANDALONE_BRAND_PREFIXES = [
  '/meri-gold-round',
  '/merigoldround',
  '/sites',
  '/tenant-site',
  '/apps/invicta/play',
  // The Invicta Studio is an application, not a marketing page: it carries
  // its own Invicta chrome (branded header, signed-in state, sign-out) and
  // must never be wrapped in the Elevate marketing header, footer, or the
  // public PARIS launcher.
  '/apps/invicta/studio',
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
  // Tenant sites arrive through a middleware rewrite, so the browser path is
  // the visitor's own ('/'), never '/tenant-site'. The host is the signal:
  // the pre-paint bootstrap has already flagged <html> (and CSS hides the
  // platform chrome from the first frame), and this state removes the chrome
  // from the DOM entirely once hydration lands. A tenant site must open with
  // its own branding only — never the platform's header, footer, or launcher.
  const [tenantHost, setTenantHost] = useState(false);
  useEffect(() => {
    if (document.documentElement.classList.contains(TENANT_HOST_CLASS) || isTenantSiteHost(window.location.hostname)) {
      setTenantHost(true);
    }
  }, []);
  const operational = matchesPrefix(pathname, OPERATIONAL_PREFIXES);
  const standaloneBrand = matchesPrefix(pathname, STANDALONE_BRAND_PREFIXES)
    || /^\/apps\/website-builder\/edit\/[^/]+\/preview(?:\/|$)/.test(pathname);
  // Owner order (Jan 1, 2027): the "Watch a quick guide" banner comes off
  // the homepage. The visitor guide stays on the other public pages.
  const isHomepage = pathname === '/';

  if (operational || standaloneBrand || tenantHost) {
    return (
      <div id="main-content" tabIndex={-1} className="min-h-dvh focus:outline-none">
        {children}
      </div>
    );
  }

  return (
    <>
      <div className="platform-chrome" style={{ display: 'contents' }}>{header}</div>
      {!storeOnly && !isHomepage && <VisitorCommercial key={pathname} path={pathname} />}
      <div id="main-content" tabIndex={-1} className="site-main focus:outline-none">
        <RouteTransition>
          {children}
          {!storeOnly ? <div className="platform-chrome" style={{ display: 'contents' }}><PublicPathwayLinks /></div> : null}
        </RouteTransition>
      </div>
      <div className="platform-chrome" style={{ display: 'contents' }}>{footer}</div>
      {!storeOnly && !pathname.startsWith('/store') ? <div className="platform-chrome" style={{ display: 'contents' }}>{paris}</div> : null}
    </>
  );
}
