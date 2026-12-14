import { createMiddlewareSupabaseClient, hasSupabaseAuthCookie } from '@/lib/supabase/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { PORTAL_PREVIEW_SESSION_COOKIE } from '@/lib/admin/portal-preview';
import { COURSE_PREVIEW_COOKIE, hasMatchingCoursePreview } from '@/lib/admin/course-preview-cookie';
import { HOST_SHOP_PREVIEW_SESSION_COOKIE } from '@/lib/admin/host-shop-preview-cookie';
import { verifyPortalPreviewHandoff } from '@/lib/admin/portal-preview-handoff';
import { isLmsCoursePath, isLmsWorkbookPath, LEGACY_LMS_ORIGIN } from '@/lib/routing/lms-host';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import { LMS_HOST } from '@/lib/routing/portal-map';
import { publicUrl } from '@/lib/routing/public-origin';

/**
 * Authenticated LMS namespaces. This is a defense-in-depth request boundary;
 * route layouts/pages must still enforce role/tenant authorization.
 */
const PROTECTED_PREFIXES = [
  '/workbooks',
  '/lms/dashboard',
  '/lms/onboarding',
  '/lms/courses',
  '/lms/progress',
  '/lms/assignments',
  '/lms/calendar',
  '/lms/certificates',
  '/lms/messages',
  '/lms/support',
  '/lms/career',
  '/lms/scorm',
  '/scorm/job-ready',
  '/onboarding/learner',
  '/learner',
  '/onboarding',
  '/apprentice',
  '/apprenticeship',
  '/admin-preview',
  // Protect the complete Host Shop operational namespace. The login route is
  // explicitly exempted in isProtectedPath so onboarding, MOU, orientation,
  // resources, and any future child route fail closed before React renders.
  '/host-shop',
  '/parent-portal',
  '/cosmetology-host-shop',
  '/employer',
  '/workforce',
  '/portal-guide',
  '/program-holder',
  '/creator',
  '/account',
  '/billing',
  '/builder',
  '/ai',
  '/ai-chat',
  '/ai-chat-standalone',
] as const;

function isProtectedPath(pathname: string) {
  if (pathname === '/host-shop/login' || pathname.startsWith('/host-shop/login/')) {
    return false;
  }

  // Any route explicitly named as a dashboard is private even if a new role
  // namespace is added and forgotten in PROTECTED_PREFIXES.
  if (
    pathname === '/dashboard' ||
    pathname.endsWith('/dashboard') ||
    pathname.includes('/dashboard/')
  )
    return true;
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * API namespaces whose requests carry the learner session. Middleware
 * resolves (and, when needed, refreshes) the session for these too, so
 * an API-only session — the workbook / PWA pattern, where no protected
 * page navigation happens for long stretches — gets its rotated cookies
 * persisted before the access token lapses. Route handlers still make
 * their own authorization decisions; this pass never admits a request
 * by itself.
 */
const AUTHENTICATED_API_PREFIXES = [
  '/api/workbooks',
  '/api/enrollments',
  '/api/learner',
  '/api/auth',
] as const;

function isAuthenticatedApiPath(pathname: string) {
  // These handlers establish a NEW session from a password or one-time token.
  // Refreshing the old cookie first can throttle/block the replacement, or
  // attach old-session deletion cookies to the successful sign-in response.
  // Their handlers still validate credentials, apply rate limits, and write
  // the new session; authenticated endpoints such as /api/auth/me stay below.
  if (pathname === '/api/auth/signin' || pathname === '/api/auth/recovery-callback') {
    return false;
  }
  return AUTHENTICATED_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function loginPathFor(pathname: string) {
  if (pathname === '/host-shop/dashboard' || pathname.startsWith('/host-shop/dashboard/')) {
    return '/host-shop/login';
  }
  return '/login';
}

/**
 * Portal namespaces a signed cross-domain administrator preview can open
 * (the destinations of portalPreviewDestination). A preview arrives with
 * the signed handoff session cookie instead of an LMS Supabase session, so
 * the session gate below must not bounce it through /login before the
 * page-level resolver can verify it.
 */
const PORTAL_PREVIEW_PREFIXES = ['/program-holder', '/host-shop', '/apprentice', '/lms'] as const;

function isPortalPreviewPath(pathname: string) {
  return PORTAL_PREVIEW_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function hasVerifiedPortalPreviewHandoff(req: NextRequest) {
  const token = req.cookies.get(PORTAL_PREVIEW_SESSION_COOKIE)?.value;
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (token && verifyPortalPreviewHandoff(token)) return true;
  const pathname = req.nextUrl.pathname;
  if (pathname !== '/host-shop/dashboard' && !pathname.startsWith('/host-shop/dashboard/')) return false;
  const shopToken = req.cookies.get(HOST_SHOP_PREVIEW_SESSION_COOKIE)?.value;
  return Boolean(shopToken && verifyPortalPreviewHandoff(shopToken));
}

function authCookieOptions(
  name: string,
  options: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const isAuthCookie = name.startsWith('sb-') && name.includes('-auth-token');
  return {
    ...(options || {}),
    ...(isAuthCookie && process.env.NODE_ENV === 'production'
      ? { domain: '.elevateforhumanity.org', secure: true }
      : {}),
  };
}

function redirectToLogin(req: NextRequest, pathname: string) {
  // Base the login redirect on the request's public origin (which keeps a
  // legacy-host course preview on its original host), never on req.url
  // directly: behind the proxy hop req.url carries the internal bind
  // origin, so the shared derivation falls back to the canonical LMS host.
  const loginUrl = publicUrl(req, loginPathFor(pathname), LMS_HOST);
  loginUrl.searchParams.set('redirect', `${pathname}${req.nextUrl.search}`);
  const response = NextResponse.redirect(loginUrl);
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('Vary', 'Cookie');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return response;
}

/**
 * Refresh Supabase sessions once at the LMS request boundary and persist any
 * rotated cookies. Protected portal routes fail closed for anonymous/expired
 * sessions before React renders anything.
 */
export async function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;

  const host = req.headers.get('host') ?? req.nextUrl.host;
  if ((req.method === 'GET' || req.method === 'HEAD') && host === new URL(LEGACY_LMS_ORIGIN).host) {
    const rawReturn = req.nextUrl.searchParams.get('next') || req.nextUrl.searchParams.get('redirect');
    const loginReturn = pathname === '/login' ? validateRedirect(rawReturn, '') : '';
    const target = loginReturn ? new URL(loginReturn, LEGACY_LMS_ORIGIN) : null;
    const courseReturn = target && isLmsCoursePath(target.pathname)
      && [LMS_HOST, LEGACY_LMS_ORIGIN].includes(target.origin);
    const canonicalWorkbookReturn = target && isLmsWorkbookPath(target.pathname)
      && new URL(rawReturn ?? '', LEGACY_LMS_ORIGIN).origin === LMS_HOST;
    // Keep legacy workbook requests on their original origin so a reload can
    // recover the learner's saved-in-browser draft after an interrupted save.
    const keepCoursePreview = hasMatchingCoursePreview(
      courseReturn && target ? target.pathname : pathname,
      req.cookies.get(COURSE_PREVIEW_COOKIE)?.value,
    );
    if ((isLmsCoursePath(pathname) || courseReturn || canonicalWorkbookReturn)
        && !keepCoursePreview && !hasVerifiedPortalPreviewHandoff(req)) {
      return NextResponse.redirect(new URL(pathname + req.nextUrl.search, LMS_HOST), {
        status: 307,
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
  }

  const protectedPath = isProtectedPath(pathname);

  if (
    !protectedPath &&
    (pathname.startsWith('/_next') ||
      pathname.startsWith('/favicon') ||
      /\.[a-z0-9]+$/i.test(pathname))
  ) {
    return NextResponse.next();
  }
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-pathname', pathname);

  let response = NextResponse.next({ request: { headers: requestHeaders } });

  // Public entry points (especially /login and /host-shop/login) must render
  // without a network session refresh. A stale cross-subdomain cookie used to
  // make the public login shell wait on Supabase during an outage.
  // A verified signed preview handoff is a first-class credential for the
  // preview-capable portals: skip the Supabase session requirement and let
  // the page-level resolver re-verify the actor and target profiles and fail
  // closed. Forged or expired handoffs fall through to the session gate.
  const previewHandoffVerified =
    protectedPath && isPortalPreviewPath(pathname) && hasVerifiedPortalPreviewHandoff(req);

  // One client factory for both session passes below: the setAll wiring
  // persists rotated cookies onto the request (so downstream handlers
  // see the fresh session) and onto the response (so the browser does).
  const buildSessionClient = () =>
    createMiddlewareSupabaseClient(req, (cookiesToSet) => {
      cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
      requestHeaders.set('cookie', req.cookies.toString());
      response = NextResponse.next({ request: { headers: requestHeaders } });
      cookiesToSet.forEach(({ name, value, options }) => {
        response.cookies.set(
          name,
          value,
          authCookieOptions(name, options as Record<string, unknown>) as any,
        );
      });
    });

  if (protectedPath && !previewHandoffVerified) {
    // Do not spend the bounded Supabase network timeout proving that a request
    // with no session cookie is anonymous. This keeps every role-specific PWA
    // entry point responsive during a Supabase slowdown or cold start.
    if (!hasSupabaseAuthCookie(req)) return redirectToLogin(req, pathname);

    // Shared session resolution: an expired access token with a valid
    // refresh token is recovered here (the resolver refreshes once and
    // the wiring above persists the rotated cookies) instead of the old
    // bare getUser(), which answered the expired token with a bounce to
    // /login.
    const session = await getVerifiedUser(buildSessionClient());

    // A provider timeout or refresh throttle does not invalidate a learner's
    // session. Keep the protected page closed and let the same URL be retried,
    // rather than sending an already signed-in learner through login again.
    if (session.status === 'verification_unavailable') {
      const unavailable = new NextResponse(
        'Sign-in verification is temporarily unavailable. Refresh this page shortly to reopen your workbook or course. Your saved work has not changed.',
        { status: 503, headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'private, no-store, max-age=0',
          'Retry-After': '30',
          'Vary': 'Cookie',
          'X-Robots-Tag': 'noindex, nofollow, noarchive',
        } },
      );
      for (const cookie of response.cookies.getAll()) unavailable.cookies.set(cookie);
      return unavailable;
    }

    if (session.status !== 'authenticated') {
      const redirect = redirectToLogin(req, pathname);
      // Supabase clears revoked/expired sessions through setAll. Preserve those
      // mutations on the actual response or the browser retries the stale token.
      for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
      return redirect;
    }
  }

  if (!protectedPath && isAuthenticatedApiPath(pathname) && hasSupabaseAuthCookie(req)) {
    // API requests never render a page, so there is no later navigation
    // to refresh the session on: resolve it here so the rotated cookies
    // are persisted on this response and the route handler's own
    // resolver call sees the fresh session. Anonymous and expired
    // sessions fall through — the route handler answers its own 401 —
    // but a temporary verification failure keeps the platform's 503
    // semantics instead of masquerading as a sign-out.
    const session = await getVerifiedUser(buildSessionClient());
    if (session.status === 'verification_unavailable') {
      const unavailable = NextResponse.json(
        { error: 'Sign-in verification is temporarily unavailable.' },
        {
          status: 503,
          headers: {
            'Cache-Control': 'private, no-store, max-age=0',
            'Retry-After': '30',
            Vary: 'Cookie',
          },
        },
      );
      for (const cookie of response.cookies.getAll()) unavailable.cookies.set(cookie);
      return unavailable;
    }
  }

  response.cookies.set('__efh_pathname', pathname, {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60,
  });

  if (protectedPath) {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  return response;
}

export const config = {
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
