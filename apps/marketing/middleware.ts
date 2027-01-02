import { INVICTA_PLAY_PATH, isInvictaPlayRequest, isPlayCommerceOrPaidMutation, playActionsEnabled } from '@/lib/invicta/play-distribution';
import { learnerOnboardingReturn } from '@/lib/routing/learner-onboarding-bridge';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { createMiddlewareSupabaseClient, hasSupabaseAuthCookie } from '@/lib/supabase/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import {
  hostPageAliasPath,
  rewriteCustomDomainRequest,
  rewriteHostPageAliasRequest,
  rewriteTenantAppHostRequest,
  tenantSlugFromAppHost,
} from '@/lib/tenant/middleware-tenant-routing';
import { ADMIN_HOST, LMS_HOST, MARKETING_HOST, getPortalKeyFromPath, PORTAL_MAP } from '@/lib/routing/portal-map';
import { getPublicRuntimeService } from '@/lib/health/public-runtime-service';
import {
  checkProgramPage,
  checkTenantPage,
  dynamicProgramSlug,
  resolveCustomHostCorrection,
  resolveProgramCorrection,
  resolveTenantCorrection,
} from '@/lib/routing/existence-gate';
import { isWithdrawnProgramRequest } from '@/lib/programs/withdrawn-programs.mjs';
import { resolvePublicEntryAlias, resolvePublicPageRedirect } from '@/lib/routing/public-entry-aliases.mjs';

// These route families are authenticated operational software, not public
// marketing pages. Protect the complete family so child routes cannot inherit
// a weaker boundary than their dashboard entry point.
const PROTECTED_PORTAL_PREFIXES = [
  '/onboarding/learner',
  '/case-manager',
  '/workforce-board',
  '/provider',
  '/tax-software/self-file',
  '/tax-software/office',
] as const;

// Competency forms are operational apprenticeship records. They used to be
// rendered by the public marketing app, which made blank sign-off sheets and
// agreements crawlable. Keep one hard boundary here: the marketing host never
// serves this route family and hands it to the authenticated LMS instead.
const PRIVATE_APP_REDIRECTS = [
  {
    prefix: '/compliance/competency-verification',
    destination: '/apprenticeship/compliance',
  },
] as const;

const ELEVATE_PUBLIC_HOSTS = new Set([
  'elevateforhumanity.org',
  'www.elevateforhumanity.org',
  'app.elevateforhumanity.org',
  'admin.elevateforhumanity.org',
  'portal.elevateforhumanity.org',
  'store.elevateforhumanity.org',
  'testing.elevateforhumanity.org',
  // Supersonic Fast Cash is a first-party Elevate business whose site is
  // the main app's tax section (owner model: her businesses live on the
  // Elevate platform). Its domain must serve the real marketing routes
  // (/tax, /tax-prep, /tax-software) — without this entry the host falls
  // into the custom-tenant path and serves the generic tenant shell.
  'supersonicfastcash.org',
  'www.supersonicfastcash.org',
]);

const DEPLOYMENT_HOST_SUFFIXES = ['.northflank.app', '.run.app'] as const;

const STORE_RUNTIME_ALLOWED_PREFIXES = [
  '/store', '/login', '/signup', '/register', '/forgot-password', '/reset-password', '/auth',
  '/privacy', '/terms-of-service', '/security-and-data-protection',
  '/api/store', '/api/webhooks/store', '/api/auth', '/api/version', '/api/ping', '/api/health', '/api/ready',
] as const;

function isProtectedPortal(pathname: string) {
  return PROTECTED_PORTAL_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function cookieOptions(name: string, options: Record<string, unknown> | undefined): Record<string, unknown> {
  const isAuthCookie = name.startsWith('sb-') && name.includes('-auth-token');
  return {
    ...(options || {}),
    ...(isAuthCookie && process.env.NODE_ENV === 'production'
      ? { domain: '.elevateforhumanity.org', secure: true }
      : {}),
  };
}

function normalizeHost(value: string | null | undefined) {
  return (value || '').split(',')[0].trim().split(':')[0].toLowerCase();
}

function requestHost(req: NextRequest) {
  const direct = normalizeHost(req.headers.get('host'));
  const forwarded = normalizeHost(req.headers.get('x-forwarded-host'));

  // Prefer an explicitly recognized Elevate public host from either header.
  // Enterprise proxies and multi-hop CDNs can rewrite X-Forwarded-Host; treating
  // that rewritten value as a customer custom domain can incorrectly send a
  // normal www request through tenant routing and produce intermittent 404s.
  if (ELEVATE_PUBLIC_HOSTS.has(direct)) return direct;
  if (ELEVATE_PUBLIC_HOSTS.has(forwarded)) return forwarded;

  // Northflank/deployment hosts remain operational surfaces and should not be
  // mistaken for tenant custom domains when a proxy supplies both headers.
  if (isDeploymentHost(direct)) return direct;
  if (isDeploymentHost(forwarded)) return forwarded;

  return forwarded || direct;
}

function isStaticRequest(pathname: string) {
  return pathname.startsWith('/_next') || pathname.startsWith('/favicon') || pathname.startsWith('/robots.txt') || pathname.startsWith('/sitemap') || /\.[a-z0-9]+$/i.test(pathname);
}

function isCustomTenantHost(host: string) {
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') return false;
  if (isDeploymentHost(host)) return false;
  if (ELEVATE_PUBLIC_HOSTS.has(host)) return false;
  if (host.endsWith('.elevateforhumanity.org')) return false;
  return true;
}

function isDeploymentHost(host: string) {
  return DEPLOYMENT_HOST_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix),
  );
}

function deploymentHostResponse(
  pathname: string,
  search: string,
  requestHeaders: Headers,
) {
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.headers.set(
    'Link',
    `<https://www.elevateforhumanity.org${pathname}${search}>; rel="canonical"`,
  );
  return response;
}

function isStoreRuntimeAllowed(pathname: string): boolean {
  return STORE_RUNTIME_ALLOWED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function handleStoreOnlyRuntime(req: NextRequest, pathname: string): NextResponse | null {
  if (getPublicRuntimeService() !== 'store') return null;
  if (pathname === '/') {
    const url = req.nextUrl.clone();
    url.pathname = '/store';
    return NextResponse.redirect(url, 307);
  }
  // Provider callbacks must reach Store's verified handlers without a Marketing hop.
  const commerceCallbacks = ['/api/webhooks/paypal-billing', '/api/webhooks/quickbooks'];
  // These handlers are called by Store's trial form and PARIS advisor. A
  // cross-origin POST redirect loses the same-origin response/cookie boundary.
  const storeExperienceEndpoints = ['/api/trial/start-managed', '/api/ai-chat', '/api/voice/natural'];
  // The Invicta store page's own purchase actions belong here too:
  // its Subscribe and trial buttons POST to these endpoints from the
  // store origin, and the 307 cross-origin redirect below makes the
  // browser drop the response — the buttons answered only "Failed to
  // fetch" and the upgrade door could not restore the ability to
  // work (trial-wall defect, Dec 28, 2026).
  const appCheckoutEndpoints = [
    '/api/apps/upgrade',
    '/api/apps/course-builder/checkout',
    '/api/apps/invicta/checkout',
    '/api/apps/invicta/start-trial',
  ];
  if (commerceCallbacks.includes(pathname) || storeExperienceEndpoints.includes(pathname) || appCheckoutEndpoints.includes(pathname) || isStoreRuntimeAllowed(pathname)) return NextResponse.next();
  return NextResponse.redirect(new URL(`https://www.elevateforhumanity.org${pathname}${req.nextUrl.search}`), 307);
}

/**
 * Address-correction redirects (lib/routing/existence-gate): the
 * tenant and program renderers learn of a miss only after an async
 * load, inside streamed layouts, so their notFound() answered a
 * soft-404 (HTTP 200). A confirmed miss is a wrong address — moved or
 * mistyped — and moved pages keep redirects (owner ruling, Dec 27,
 * 2026: "I don't want not found — I want the real address
 * corrected"). The gate therefore answers a proven miss here, before
 * rendering starts, with a permanent redirect (308) to the corrected
 * real address it resolved and verified from the platform's own
 * records. A correction of null means the address exists or the
 * verdict is uncertain — the request then renders exactly as before.
 */
function redirectToAddress(url: URL) {
  return NextResponse.redirect(url, 308);
}

function platformHomeRedirect() {
  return NextResponse.redirect('https://www.elevateforhumanity.org/', 308);
}

function isReadRequest(req: NextRequest) {
  return req.method === 'GET' || req.method === 'HEAD';
}

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isInvictaPlayRequest(req.headers) && isPlayCommerceOrPaidMutation(pathname,req.method,{playActionsEnabled:playActionsEnabled(process.env.INVICTA_PLAY_ACTIONS)})) {
    if(pathname.startsWith('/api/')) return NextResponse.json({error:'Purchases and paid jobs are unavailable in the Android app.'},{status:403,headers:{'Cache-Control':'no-store'}});
    return NextResponse.redirect(new URL(INVICTA_PLAY_PATH,'https://www.elevateforhumanity.org'),307);
  }
  if (isWithdrawnProgramRequest(pathname, req.nextUrl.searchParams.get('program'))) {
    return new NextResponse('This program is no longer available.', {
      status: 410,
      headers: {'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Content-Type':'text/plain; charset=utf-8'},
    });
  }
  // Infrastructure probes use internal hosts as well as public domains. These
  // exact service endpoints must never enter tenant, auth or canonical routing.
  if (['/api/ping', '/api/ready', '/api/health'].includes(pathname)) {
    const response = NextResponse.next();
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }
  // Supersonic Fast Cash serves its OWN llms.txt on its own domain; the
  // platform-wide public/llms.txt describes Elevate. Rewrite before the
  // static pass-through below. Every other host is untouched.
  if (pathname === '/llms.txt') {
    const earlyHost = requestHost(req);
    if (earlyHost === 'supersonicfastcash.org' || earlyHost === 'www.supersonicfastcash.org') {
      const url = req.nextUrl.clone();
      url.pathname = '/supersonic-llms.txt';
      return NextResponse.rewrite(url);
    }
  }
  // Supersonic Fast Cash's own pricing lives at /tax-software/pricing.
  // The root /pricing route is the Elevate career-training pricing page,
  // so on the Supersonic host a bare /pricing served another business's
  // prices to anyone who typed it. Rewrite to the tax pricing page (the
  // address stays /pricing), Supersonic hosts only; every other host is
  // untouched.
  if (pathname === '/pricing') {
    const pricingHost = requestHost(req);
    if (pricingHost === 'supersonicfastcash.org' || pricingHost === 'www.supersonicfastcash.org') {
      const url = req.nextUrl.clone();
      url.pathname = '/tax-software/pricing';
      return NextResponse.rewrite(url);
    }
  }
  if (isStaticRequest(pathname) && !isProtectedPortal(pathname) && !getPortalKeyFromPath(pathname) && !pathname.startsWith('/admin/') && !pathname.startsWith('/cosmetology-host-shop/')) return NextResponse.next();

  const retiredPublicPage = resolvePublicPageRedirect({
    host: requestHost(req), pathname, search, method: req.method, marketingHost: MARKETING_HOST,
  });
  if (retiredPublicPage) return NextResponse.redirect(retiredPublicPage, 308);

  // Consolidate testing entry points before store-only routing can return a 404.
  if (['/store/testing', '/testing-center', '/testing/testing-center', '/testing/epa-608', '/testing/epa608'].includes(pathname)) {
    return NextResponse.redirect(new URL('/testing' + search, 'https://www.elevateforhumanity.org'), 308);
  }

  const storeRuntimeResponse = handleStoreOnlyRuntime(req, pathname);
  if (storeRuntimeResponse) return storeRuntimeResponse;

  // Redirect unauthenticated entry at the edge: do not rely on a page render
  // or client navigation to return the canonical login redirect status.
  if (pathname === '/login' && getPublicRuntimeService() !== 'store') {
    const target = new URL('/login', LMS_HOST);
    for (const key of ['next', 'redirect', 'reason']) {
      const value = req.nextUrl.searchParams.get(key);
      if (value) target.searchParams.set(key, key === 'reason' ? value :
        learnerOnboardingReturn(value, MARKETING_HOST, LMS_HOST) || value);
    }
    return NextResponse.redirect(target, 307);
  }

  const host = requestHost(req);

  // Marketing links to the existing Store application; it does not serve a
  // second public storefront. Keep mutation callbacks on their existing URLs.
  const marketingStoreHost = ['www.elevateforhumanity.org', 'elevateforhumanity.org'].includes(host) || host.endsWith('.run.app');
  if (marketingStoreHost && ['GET', 'HEAD'].includes(req.method) && (pathname === '/store' || pathname.startsWith('/store/'))) {
    return NextResponse.redirect(new URL(pathname + search, 'https://store.elevateforhumanity.org'), 307);
  }

  if (host === 'elevateforhumanity.org') {
    return NextResponse.redirect(
      new URL(`https://www.elevateforhumanity.org${pathname}${search}`),
      308,
    );
  }

  const privateAppRoute = PRIVATE_APP_REDIRECTS.find(
    ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (privateAppRoute) {
    const destination = new URL(privateAppRoute.destination, LMS_HOST);
    const response = NextResponse.redirect(destination, 308);
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  const adminCanonicalPaths: Record<string, string> = {
    '/auth/admin/reset-password': '/auth/reset-password',
    '/instructor/instructors/performance': '/instructors/performance',
  };
  const adminDestination = adminCanonicalPaths[pathname];
  if (adminDestination) {
    const destination = new URL(adminDestination, ADMIN_HOST);
    destination.search = search;
    const response = NextResponse.redirect(destination, 307);
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    return response;
  }

  // The staff portal's one authority is the Admin app (owner ruling,
  // Dec 30, 2026): the marketing /staff fork is retired, and every /staff
  // address keeps a permanent redirect to its Admin staff-portal twin
  // (/staff -> /staff-portal, /staff/attendance -> /staff-portal/attendance).
  if (pathname === '/staff' || pathname.startsWith('/staff/')) {
    const destination = new URL(`/staff-portal${pathname.slice('/staff'.length)}`, ADMIN_HOST);
    destination.search = search;
    const response = NextResponse.redirect(destination, 308);
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  const legacyStudentPaths: Record<string, string> = {
    '/student': '/lms/dashboard',
    '/student-portal': '/lms/dashboard',
    '/student/dashboard': '/lms/dashboard',
    '/student/login': '/login',
  };
  const studentDestination = legacyStudentPaths[pathname];
  if (studentDestination) {
    const destination = new URL(studentDestination, LMS_HOST);
    destination.search = search;
    const response = NextResponse.redirect(destination, 307);
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  // Exact public aliases must precede the portal prefix registry. Nested
  // employer/testing paths retain their operational ownership and auth gates.
  const publicEntry = resolvePublicEntryAlias({
    host, pathname, search, method: req.method,
    marketingHost: MARKETING_HOST, lmsHost: LMS_HOST,
  });
  if (publicEntry) {
    const response = NextResponse.redirect(publicEntry, 307);
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    if (pathname.replace(/\/$/, '') === '/learner/dashboard') {
      response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    return response;
  }

  // Operational portal URLs on www must never render marketing catch-all
  // pages. Resolve ownership from the same registry used by portal links.
  const portalKey = getPortalKeyFromPath(pathname);
  const portal = portalKey ? PORTAL_MAP[portalKey] : null;
  const legacyAdmin = pathname === '/admin' || pathname.startsWith('/admin/') || pathname === '/dashboard' || pathname.startsWith('/dashboard/') || pathname === '/studio' || pathname.startsWith('/studio/');
  const legacyHostShop = pathname === '/cosmetology-host-shop' || pathname.startsWith('/cosmetology-host-shop/');
  if ((portal && portal.subdomain !== 'marketing') || legacyAdmin || legacyHostShop) {
    const destination = new URL(
      legacyHostShop ? pathname.replace('/cosmetology-host-shop', '/host-shop') : pathname,
      legacyAdmin ? ADMIN_HOST : portal?.host || LMS_HOST,
    );
    destination.search = search;
    const response = NextResponse.redirect(destination, 307);
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return response;
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-pathname', `${pathname}${search}`);

  // Build and provider URLs are operational deployment surfaces, not public
  // websites or customer custom domains. Keep them usable for health checks
  // while preventing search engines from indexing a second copy of Marketing.
  if (isDeploymentHost(host) && !isProtectedPortal(pathname)) {
    return deploymentHostResponse(pathname, search, requestHeaders);
  }

  if (pathname.startsWith('/api/tenant-sites/')) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const tenantSlug = tenantSlugFromAppHost(host);
  // Platform API routes are host-independent; the tenant rewrites
  // below exist for rendered pages only. Without this pass-through,
  // an /api/ path on a tenant host is rewritten into the
  // /tenant-site/ page namespace, where no route handler exists —
  // the tenant catch-all page answers 200 HTML and the caller never
  // reaches the API. That silently killed the public Invicta demo on
  // joininvicta.com: its POST /api/apps/invicta/demo/jobs was
  // rewritten to /tenant-site/api/... and answered with a web page,
  // so every goal was rejected at submission (Jan 1, 2027).
  if (
    pathname.startsWith('/api/') &&
    (tenantSlug || isCustomTenantHost(host))
  ) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }
  const aliasPath = tenantSlug ? hostPageAliasPath(tenantSlug) : null;
  if (tenantSlug && aliasPath) return rewriteHostPageAliasRequest(req, aliasPath, requestHeaders);
  if (tenantSlug) {
    // Address-correction gate, tenant-site family: a dead tenant
    // subdomain or a junk page under a live one redirects (308) to
    // the corrected real address. Tenant /admin paths are operational
    // and keep their own handling in the rewrite below.
    if (isReadRequest(req) && pathname !== '/admin' && !pathname.startsWith('/admin/')) {
      const verdict = await checkTenantPage('tenant-site', tenantSlug, pathname);
      if (verdict === 'missing') {
        const correction = await resolveTenantCorrection('tenant-site', tenantSlug, pathname);
        if (correction?.kind === 'tenant') {
          return redirectToAddress(
            new URL(
              correction.path,
              `https://${correction.subdomain}.elevateforhumanity.org`,
            ),
          );
        }
        if (correction?.kind === 'platform-home') return platformHomeRedirect();
      }
    }
    return rewriteTenantAppHostRequest(req, tenantSlug, pathname, requestHeaders);
  }
  if (isCustomTenantHost(host)) {
    // Address-correction gate, custom-domain family: an unmapped host,
    // a dead tenant site, or a junk page under a live one redirects
    // (308) to the corrected real address — the registered domain the
    // host was mistyped from, the real page on this domain, or the
    // platform home. API paths are not renderer pages and keep their
    // existing handling.
    if (isReadRequest(req) && !pathname.startsWith('/api/')) {
      const correction = await resolveCustomHostCorrection(host, pathname);
      if (correction?.kind === 'host') {
        if (correction.host === host) {
          const url = req.nextUrl.clone();
          url.pathname = correction.path;
          url.search = '';
          return redirectToAddress(url);
        }
        return redirectToAddress(new URL(correction.path, `https://${correction.host}`));
      }
      if (correction?.kind === 'platform-home') return platformHomeRedirect();
    }
    return rewriteCustomDomainRequest(req, host, pathname, requestHeaders);
  }

  // Address-correction gate, platform-host families: /sites/<subdomain>/...
  // is the tenant renderer on the platform host, and /programs/<slug>
  // is the dynamic program page. Confirmed misses redirect (308) to
  // the corrected real address.
  if (isReadRequest(req)) {
    const sitesMatch = pathname.match(/^\/sites\/([^/]+)(\/.*)?$/);
    if (sitesMatch) {
      const verdict = await checkTenantPage('sites', sitesMatch[1], sitesMatch[2] ?? '');
      if (verdict === 'missing') {
        const correction = await resolveTenantCorrection('sites', sitesMatch[1], sitesMatch[2] ?? '');
        if (correction?.kind === 'tenant') {
          const url = req.nextUrl.clone();
          url.pathname = correction.path === '/'
            ? `/sites/${correction.subdomain}`
            : `/sites/${correction.subdomain}${correction.path}`;
          url.search = '';
          return redirectToAddress(url);
        }
        if (correction?.kind === 'platform-home') {
          const url = req.nextUrl.clone();
          url.pathname = '/';
          url.search = '';
          return redirectToAddress(url);
        }
      }
    } else {
      const programSlug = dynamicProgramSlug(pathname);
      if (programSlug) {
        const verdict = await checkProgramPage(programSlug);
        if (verdict === 'missing') {
          const correction = await resolveProgramCorrection(programSlug);
          if (correction) {
            const url = req.nextUrl.clone();
            url.pathname = correction.kind === 'program'
              ? `/programs/${correction.slug}`
              : '/programs';
            url.search = '';
            return redirectToAddress(url);
          }
        }
      }
    }
  }

  // Preserve the pathname header for all requests so the root layout can
  // reliably distinguish operational software from public marketing chrome.
  if (!isProtectedPortal(pathname)) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const loginRedirect = () => {
    const taxWorkspace = pathname === '/tax-software/self-file' || pathname.startsWith('/tax-software/self-file/') || pathname === '/tax-software/office' || pathname.startsWith('/tax-software/office/');
    const loginUrl = taxWorkspace
      ? new URL('/tax-software/login', MARKETING_HOST)
      : new URL('/login', LMS_HOST);
    loginUrl.searchParams.set('redirect', taxWorkspace ? `${pathname}${search}` : `${MARKETING_HOST}${pathname}${search}`);
    const result = NextResponse.redirect(loginUrl);
    result.headers.set('Cache-Control', 'private, no-store, max-age=0');
    result.headers.set('Vary', 'Cookie');
    result.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return result;
  };
  if (!hasSupabaseAuthCookie(req)) return loginRedirect();

  let response = NextResponse.next({ request: { headers: requestHeaders } });
  const supabase = createMiddlewareSupabaseClient(req, (cookiesToSet) => {
    cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
    requestHeaders.set('cookie', req.cookies.toString());
    response = NextResponse.next({ request: { headers: requestHeaders } });
    cookiesToSet.forEach(({ name, value, options }) => {
      response.cookies.set(name, value, cookieOptions(name, options as Record<string, unknown>) as any);
    });
  });

  // Shared session resolution (lib/auth/resolve-session): an expired
  // access token with a valid refresh token is recovered here — the
  // resolver refreshes once and the wiring above persists the rotated
  // cookies — instead of bouncing a signed-in user to login. A temporary
  // verification failure keeps the protected page closed with a 503 (the
  // session may well be valid), while anonymous and expired sessions
  // keep the historical login redirect below.
  const session = await getVerifiedUser(supabase);
  if (session.status === 'verification_unavailable') {
    const unavailable = new NextResponse(
      'Sign-in verification is temporarily unavailable. Refresh this page shortly to try again.',
      {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          'Retry-After': '30',
          Vary: 'Cookie',
          'X-Robots-Tag': 'noindex, nofollow, noarchive',
        },
      },
    );
    for (const cookie of response.cookies.getAll()) unavailable.cookies.set(cookie);
    return unavailable;
  }
  if (session.status !== 'authenticated' || !session.user) {
    const redirect = loginRedirect();
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  response.cookies.set('__efh_pathname', `${pathname}${search}`, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60,
  });
  return response;
}

export const config = { runtime: 'nodejs', matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'] };
