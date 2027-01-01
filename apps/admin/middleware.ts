import { NextResponse, type NextRequest } from 'next/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { sessionCookieOptions } from '@/lib/auth/session-cookie-options';
import { studioHostRedirect } from '@/lib/pwa/studio-host';
import { publicUrl } from '@/lib/routing/public-origin';
import { siteUrls } from '@/lib/utils/site-urls';
import { checkAdminIP } from '@/lib/api/admin-ip-guard';
import { createMiddlewareSupabaseClient, hasSupabaseAuthCookie } from '@/lib/supabase/middleware';
import { PRIVILEGED_MFA_ROLES, privilegedMfaEnforcementEnabled } from '@/lib/auth/privileged-mfa';
import {
  ADMIN_ROLES,
  API_ADMIN_ROLES,
  INSTRUCTOR_ROLES,
  STAFF_ROLES,
  TESTING_CENTER_ROLES,
  hasAnyRole,
  normalizeRoles,
  type UserRole,
} from '@/lib/rbac/role-matrix';

const PUBLIC_PATHS = [
  '/',
  '/login',
  '/unauthorized',
  // The credential endpoint must be reachable before a Supabase session exists.
  // If middleware redirects this POST to /login, Next.js returns HTML and the
  // login form sees "Unexpected token '<' / <!DOCTYPE ... is not valid JSON".
  '/api/auth/admin-login',
  '/api/health',
  '/api/ping',
  // Google Cloud Run and release automation must evaluate readiness before login.
  // The endpoint exposes configuration state only; it does not expose data.
  '/api/ready',
  '/api/version',
  // Telnyx cannot present an admin browser session. The route handler verifies
  // every request with Telnyx's Ed25519 signature before processing an event.
  '/api/webhooks/telnyx',
  // Twilio webhooks verify their account-bound HMAC signature in the handler.
  '/api/webhooks/twilio/sms',
  // This internal worker authenticates with CRON_SECRET in its route handler.
  // It must bypass session middleware or cron/local worker calls are redirected
  // to /login before bearer authentication can run.
  '/api/internal/videos/process-queue',
  '/auth/confirm',
  '/auth/reset-password',
  '/install',
];

// The per-app install surfaces must render without a session: the owner
// installs Phone, Mail, Dev Studio, and Course Builder from these pages
// before (or without) signing in, exactly like the Admin /install route
// above. Installability comes from each route's in-scope manifest + service
// worker + prompt-capture button, not from a session. Exact matches only —
// the apps themselves (/phone, /mail, /studio) stay behind the auth gate,
// and an installed app opening into the sign-in is correct.
const PUBLIC_INSTALL_PATHS = new Set([
  '/phone/install',
  '/mail/install',
  '/studio/install',
  '/studio/courses/install',
]);

function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_INSTALL_PATHS.has(pathname) ||
    PUBLIC_PATHS.some(
      (path) => pathname === path || (path !== '/' && pathname.startsWith(`${path}/`)),
    ) ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon') ||
    // Public packaged images cannot carry a browser session into Next's optimizer.
    /^\/images\/.+\.(?:png|jpe?g|webp|avif|gif|svg|ico)$/i.test(pathname) ||
    /^\/[^/]+\.(?:png|jpe?g|webp|svg|ico|json|webmanifest|js|css|txt)$/i.test(pathname)
  );
}

function hasCronBearer(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  return Boolean(cronSecret && req.headers.get('authorization') === `Bearer ${cronSecret}`);
}

// These exact processors use scheduler credentials in their own handlers.
// A valid scheduler request must reach them without an administrator cookie.
const INTERNAL_WORKFLOW_CRON_PATHS = new Set([
  '/api/internal/ai-operator',
  '/api/internal/workflow-event-processor',
  '/api/internal/workflow-schedule-processor',
  '/api/internal/orchestration/process',
]);

function requiredRoles(pathname: string): readonly UserRole[] {
  const isStudio =
    pathname === '/studio' ||
    pathname.startsWith('/studio/') ||
    pathname.startsWith('/admin/studio') ||
    pathname.startsWith('/admin/dev-studio') ||
    pathname.startsWith('/dev-studio') ||
    pathname.startsWith('/api/admin/dev-studio');
  if (isStudio) return ['super_admin', 'admin'];

  const isTesting =
    pathname === '/testing-center' ||
    pathname.startsWith('/testing-center/') ||
    pathname === '/proctor-portal' ||
    pathname.startsWith('/proctor-portal/') ||
    pathname === '/exam-authorizations' ||
    pathname.startsWith('/exam-authorizations/') ||
    pathname.startsWith('/api/admin/exam-authorizations') ||
    pathname.startsWith('/api/admin/testing') ||
    pathname.startsWith('/api/proctor');
  if (isTesting) return TESTING_CENTER_ROLES;

  // The generic document upload is the member-facing upload surface (the LMS
  // proxies student uploads here; the route handler enforces profile and
  // employer-document gates). Without this branch every student upload died
  // 403 'Administrator access is required' — proven live 2026-12-11.
  if (pathname === '/api/documents/upload') {
    return [...ADMIN_ROLES, 'student', 'learner', 'apprentice', 'barber_apprentice',
      'cosmetology_apprentice', 'employer', 'partner', 'host_shop', 'host_shop_admin',
      'program_holder', 'instructor'];
  }

  if (pathname.startsWith('/instructor')) return INSTRUCTOR_ROLES;
  if (pathname.startsWith('/staff-portal') || pathname.startsWith('/api/staff')) return STAFF_ROLES;

  // The staff inbox, the Elevate Mail app, and their API enforce mailbox
  // membership downstream. Keep account administration and all other Admin
  // tools outside this grant.
  if (
    pathname === '/phone/email' ||
    pathname === '/mail' ||
    pathname.startsWith('/mail/') ||
    pathname === '/api/communications/email'
  ) return ADMIN_ROLES;

  // The shared entry immediately routes staff to their own workspace before
  // loading platform data. Other Admin pages and APIs are not staff tools.
  if (['/dashboard', '/api/auth/session', '/api/auth/signout'].includes(pathname)) return ADMIN_ROLES;

  // The WorkOne funding queue is a staff work surface by design, and it is
  // the one exception to the carve-out below: the page gates itself to
  // admin/staff and scopes every query to the January 2027 access start
  // (WORKONE_ACCESS_START_ISO), and the queue's confirm action keeps its
  // own apiRequireAdmin gate. Both gates use API_ADMIN_ROLES. Without this
  // branch the default return stripped 'staff' from this route too, so the
  // queue's own role set was redirected to /unauthorized by middleware
  // while the page admitted it — the page, the RBAC matrix and the
  // acceptance spec all disagreed with the middleware default.
  if (
    pathname === '/workone-queue' ||
    pathname.startsWith('/workone-queue/') ||
    /^\/api\/admin\/applications\/[^/]+\/confirm-workone$/.test(pathname)
  ) return API_ADMIN_ROLES;

  return ADMIN_ROLES.filter(role => role !== 'staff');
}

function platformCookieOptions(options: Record<string, unknown> | undefined, hostname: string) {
  return sessionCookieOptions({
    ...(options || {}),
    path: '/',
    sameSite: 'lax' as const,
    ...(process.env.NODE_ENV === 'production' ? { secure: true } : {}),
  }, hostname);
}

function unauthenticatedRedirect(req: NextRequest, pathname: string, search: string) {
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      {
        error: 'AUTH_REQUIRED',
        message: 'Your session expired. Sign in to continue.',
        loginUrl: '/login',
      },
      { status: 401, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } },
    );
  }
  const loginUrl = publicUrl(req, '/login', siteUrls.admin);
  loginUrl.searchParams.set('redirect', `${pathname}${search}`);
  const response = NextResponse.redirect(loginUrl);
  response.headers.set('Cache-Control', 'private, no-store, max-age=0');
  response.headers.set('Vary', 'Cookie');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return response;
}

type PendingCookie = {
  name: string;
  value: string;
  options?: Record<string, unknown>;
};

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const studioRedirect = studioHostRedirect(req.headers.get('host') || req.nextUrl.hostname, pathname, search, req.method);
  if (studioRedirect) {
    const response = NextResponse.redirect(studioRedirect, 307);
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex');
    return response;
  }

  // These two member pages belong to the LMS. Never send a member through Admin login.
  if ((req.method === 'GET' || req.method === 'HEAD') &&
      (pathname === '/program-holder/dashboard' || pathname === '/program-holder/meetings')) {
    const destination = new URL(pathname, 'https://lms.elevateforhumanity.org');
    const response = NextResponse.redirect(destination, 307);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  // Admin is private: never advertise the public marketing sitemap here.
  if (pathname === '/robots.txt') return new NextResponse('User-agent: *\nDisallow: /\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex' },
  });
  if (pathname === '/sitemap.xml') return new NextResponse(null, {
    status: 404, headers: { 'X-Robots-Tag': 'noindex' },
  });
  if (pathname === '/.well-known/security.txt') {
    return NextResponse.redirect(new URL('https://www.elevateforhumanity.org/.well-known/security.txt'), 307);
  }

  const legacyStudioPrefixes = ['/admin/studio', '/admin/dev-studio', '/dev-studio'];
  const legacyStudioPrefix = legacyStudioPrefixes.find(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (legacyStudioPrefix) {
    const canonicalUrl = req.nextUrl.clone();
    canonicalUrl.pathname = `/studio${pathname.slice(legacyStudioPrefix.length)}`;
    return NextResponse.redirect(canonicalUrl, 308);
  }
  if (pathname === '/admin/dashboard') {
    const canonicalUrl = req.nextUrl.clone();
    canonicalUrl.pathname = '/dashboard';
    return NextResponse.redirect(canonicalUrl, 308);
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    const canonicalUrl = req.nextUrl.clone();
    canonicalUrl.pathname = pathname === '/admin' ? '/dashboard' : pathname.slice('/admin'.length);
    return NextResponse.redirect(canonicalUrl, 308);
  }

  // The PBX has a server token, not a browser session. The exact ingestion
  // handler validates that token in constant time and scopes every write to
  // the configured phone system. Do not admit other internal phone paths.
  if (pathname === '/api/internal/phone/voicemail') return NextResponse.next();

  // Only this exact route uses signed GitHub OIDC instead of a browser cookie.
  // Middleware admits the request to the handler; authorizeParisWorkflow
  // verifies issuer, audience, signature, repo, branch and workflow before work.
  if (pathname === '/api/cron/paris-code-repair') return NextResponse.next();

  if (isPublicPath(pathname)) {
    // The root layout mounts MailPwaRegister instead of AdminPwaRegister
    // only when middleware marks the request with x-elevate-mail-app, and
    // that marking normally happens in the authenticated flow below. The
    // public mail install route must carry the mark too, or the signed-out
    // page registers the Admin worker and the mail worker never activates,
    // so beforeinstallprompt can never fire for Elevate Mail.
    if (pathname === '/mail/install' || pathname === '/phone/install' || pathname === '/studio/install') {
      const requestHeaders = new Headers(req.headers);
      requestHeaders.delete('x-elevate-staff-inbox');
      requestHeaders.delete('x-elevate-mail-app');
      requestHeaders.delete('x-elevate-phone-app');
      requestHeaders.delete('x-elevate-phone-install');
      requestHeaders.delete('x-elevate-phone-standalone');
      requestHeaders.delete('x-elevate-dev-studio-app');
      if (pathname === '/phone/install') requestHeaders.set('x-elevate-phone-install', '1');
      // The standalone Elevate Phone app is the only installable phone
      // identity; the gateway marks its proxied requests with the public
      // origin so the install page can carry the app manifest there (see
      // the authenticated-path mark below). The inbound header is
      // consumed here and never forwarded.
      if (pathname === '/phone/install' && req.headers.get('x-elevate-public-host') === 'phone.elevateforhumanity.org') {
        requestHeaders.set('x-elevate-phone-standalone', 'true');
      }
      requestHeaders.delete('x-elevate-public-host');
      if (pathname === '/studio/install') {
        requestHeaders.set('x-elevate-dev-studio-app', '1');
      } else {
        requestHeaders.set(pathname === '/phone/install' ? 'x-elevate-phone-app' : 'x-elevate-mail-app', '1');
      }
      return NextResponse.next({ request: { headers: requestHeaders } });
    }
    return NextResponse.next();
  }

  // Scheduled jobs have no browser session. Admit every cron route only when
  // the shared scheduler credential matches; each route verifies it again.
  if (pathname.startsWith('/api/cron/') && hasCronBearer(req)) {
    return NextResponse.next();
  }

  // Scheduled social publishing has no browser session. Admit only the exact
  // route with the scheduler secret; the route handler verifies it again.
  if (pathname === '/api/internal/social-media/process' && hasCronBearer(req)) {
    return NextResponse.next();
  }

  if (req.method === 'POST' && INTERNAL_WORKFLOW_CRON_PATHS.has(pathname) && hasCronBearer(req)) {
    return NextResponse.next();
  }

  const ipBlocked = checkAdminIP(req);
  if (ipBlocked) return ipBlocked;

  // Missing cookies are definitive: redirect locally instead of waiting up to
  // eight seconds for a remote getUser() call that cannot authenticate anyone.
  // Requests with cookies still receive full identity, role, and MFA checks.
  if (!hasSupabaseAuthCookie(req)) return unauthenticatedRedirect(req, pathname, search);

  const pendingCookies: PendingCookie[] = [];
  const requestHeaders = new Headers(req.headers);
  requestHeaders.delete('x-elevate-staff-inbox');
  requestHeaders.delete('x-elevate-mail-app');
  requestHeaders.delete('x-elevate-phone-app');
  requestHeaders.delete('x-elevate-phone-install');
  requestHeaders.delete('x-elevate-phone-standalone');
  requestHeaders.delete('x-elevate-dev-studio-app');
  if (pathname === '/phone' || pathname.startsWith('/phone/')) {
    requestHeaders.set('x-elevate-phone-app', '1');
  }
  // The Elevate Phone app lives on exactly one origin:
  // phone.elevateforhumanity.org. The PBX gateway proxies that origin's
  // app surface to this app and marks its requests with the gateway-set
  // X-Elevate-Public-Host header. Middleware translates that into the
  // internal x-elevate-phone-standalone mark (any client copy of the
  // internal mark was deleted above) and deletes the inbound header so
  // nothing downstream can read a client-supplied copy. This is a
  // presentation signal only — it gates the installable app identity
  // (manifest/app name), never authorization. The phone layout reads
  // the mark to serve that identity ONLY to the standalone origin; the
  // same /phone pages on the Admin origin are the configuration
  // surface and carry no second app identity.
  if (req.headers.get('x-elevate-public-host') === 'phone.elevateforhumanity.org') {
    requestHeaders.set('x-elevate-phone-standalone', 'true');
  }
  requestHeaders.delete('x-elevate-public-host');
  requestHeaders.set('x-pathname', `${pathname}${search}`);
  if (pathname === '/mail' || pathname.startsWith('/mail/')) {
    requestHeaders.set('x-elevate-mail-app', '1');
  }
  // Dev Studio (/studio) is a standalone installed app on this origin: the
  // root layout reads this mark to keep the Admin phone receiver out of the
  // installed app, exactly like the mail mark above. The /studio subtree
  // itself stays behind the super_admin/admin role gate in requiredRoles.
  if (pathname === '/studio' || pathname.startsWith('/studio/')) {
    requestHeaders.set('x-elevate-dev-studio-app', '1');
  }

  const supabase = createMiddlewareSupabaseClient(req, (cookiesToSet) => {
    for (const cookie of cookiesToSet) {
      req.cookies.set(cookie.name, cookie.value);
      pendingCookies.push(cookie as PendingCookie);
    }
  });

  const withCookies = (response: NextResponse) => {
    response.headers.set('Cache-Control', 'private, no-store, max-age=0');
    response.headers.set('Vary', 'Cookie');
    for (const cookie of pendingCookies) {
      response.cookies.set(cookie.name, cookie.value, platformCookieOptions(cookie.options, req.nextUrl.hostname) as any);
    }
    response.cookies.set('__efh_pathname', `${pathname}${search}`, {
      httpOnly: false,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60,
    });
    return response;
  };

  // Shared session resolution (lib/auth/resolve-session): an expired
  // access token with a valid refresh token is recovered here instead of
  // bouncing to /login, and a temporary verification failure (retryable
  // fetch error, 408/429/5xx from the auth service) answers the 503
  // below instead of masquerading as a sign-out. Anonymous and expired
  // sessions keep the historical redirect.
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    const response = pathname.startsWith('/api/')
      ? NextResponse.json(
          { error: 'AUTH_PROVIDER_UNAVAILABLE', message: 'Authentication verification is temporarily unavailable. Retry shortly.' },
          { status: 503 },
        )
      : new NextResponse('Authentication verification is temporarily unavailable. Refresh this page shortly to try again.', {
          status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
    response.headers.set('Retry-After', '30');
    return withCookies(response);
  }

  if (session.status !== 'authenticated' || !session.user) {
    return withCookies(unauthenticatedRedirect(req, pathname, search));
  }

  const user = session.user;

  const [{ data: profile }, { data: roleRows }] = await Promise.all([
    supabase.from('profiles').select('role').eq('id', user.id).maybeSingle(),
    supabase.from('user_roles').select('roles(name)').eq('user_id', user.id),
  ]);

  const secondaryRoles = (roleRows ?? [])
    .map((row) => (row as { roles?: { name?: unknown } | null }).roles?.name)
    .filter((role): role is string => typeof role === 'string');
  const effectiveRoles = normalizeRoles([profile?.role, ...secondaryRoles]);
  if (effectiveRoles.includes('staff') && !effectiveRoles.some((role) => role !== 'staff' && ADMIN_ROLES.includes(role))) {
    requestHeaders.set('x-elevate-staff-inbox', '1');
  }


  if (!hasAnyRole(effectiveRoles, requiredRoles(pathname), { adminOverride: false })) {
    return withCookies(
      pathname.startsWith('/api/')
        ? NextResponse.json(
            { error: 'FORBIDDEN', message: 'Administrator access is required.' },
            { status: 403 },
          )
        : NextResponse.redirect(publicUrl(req, '/unauthorized', siteUrls.admin)),
    );
  }

  const privileged = effectiveRoles.some((role) => PRIVILEGED_MFA_ROLES.includes(role));
  // Honor the canonical policy switch so MFA enrollment never becomes an unintended global lockout.
  if (privilegedMfaEnforcementEnabled() && privileged && pathname !== '/mfa') {
    const { data: aal, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const aal2 = !aalError && aal.currentLevel === 'aal2';

    if (!aal2) {
      if (pathname.startsWith('/api/')) {
        return withCookies(
          NextResponse.json(
            {
              error: 'MFA_REQUIRED',
              message: 'AAL2 multi-factor authentication is required for privileged access.',
            },
            { status: 403 },
          ),
        );
      }

      const mfaUrl = publicUrl(req, '/mfa', siteUrls.admin);
      mfaUrl.searchParams.set('redirect', `${pathname}${search}`);
      return withCookies(NextResponse.redirect(mfaUrl));
    }
  }

  // Session resolution may rotate the session. Forward the mutated cookies
  // to this request's server components as well as persisting them on the response.
  requestHeaders.set('cookie', req.cookies.toString());
  return withCookies(NextResponse.next({ request: { headers: requestHeaders } }));
}

export const config = {
  // Supabase SSR authentication uses the full supabase-js client. Run the
  // authorization boundary in Next.js' supported Node middleware runtime so
  // Realtime's Node feature checks are not bundled into the Edge runtime.
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};

