'use client';

import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { builderCustomerEntry } from '@/lib/auth/builder-customer-entry';
import { validateRedirect } from '@/lib/auth/validate-redirect';
import { isSharedPostLoginDestination, resolveRoleCompatiblePostLoginUrl } from '@/lib/auth/post-login-redirect';
import { siteUrls } from '@/lib/utils/site-urls';
import { resolveStudentHomePath } from '@/lib/portal/resolve-student-home';
import { resolveDashboardUrl } from '@/lib/routing/dashboard-resolver';

// Student/learner membership is not an apprentice role and must never
// override a verified employer, host-shop, or other portal identity.
const APPRENTICE_ROLES = new Set([
  'apprentice',
  'barber_apprentice',
  'cosmetology_apprentice',
]);

type SignInApiResponse = {
  success?: boolean;
  error?: string;
  message?: string;
  user?: { id?: string; email?: string };
};

// Post-sign-in lookups must never leave the button stuck on "Signing in…".
// The browser Supabase client bounds each request (timedFetch: 2.5s data /
// 15s auth), but the chain of lookups still needs its own backstop: race
// each step against a generous timeout with a human-readable error.
// (supabase-js `.abortSignal()` cannot be used for this — timedFetch owns
// the request signal and overrides any outer signal — so the race is the
// bound that actually fires here.)
const POST_SIGN_IN_STEP_TIMEOUT_MS = 15_000;
const SIGN_IN_OVERALL_TIMEOUT_MS = 30_000;

async function withSignInStepTimeout<T>(step: PromiseLike<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(`${label} took too long. Please check your connection and try again.`),
        ),
      POST_SIGN_IN_STEP_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([step, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function serverSignIn(email: string, password: string): Promise<string> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 20_000);
  let response: Response;

  try {
    response = await fetch('/api/auth/signin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify({ email: email.trim(), password }),
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        'The sign-in service took too long to respond. Your internet may be working; please retry once or use password reset.',
        { cause: error },
      );
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
  if (!contentType.includes('application/json')) {
    const raw = await response.text();
    console.error('[login] sign-in endpoint returned non-JSON', {
      status: response.status,
      contentType,
      preview: raw.slice(0, 120),
    });
    throw new Error(
      `Authentication service returned an invalid response (HTTP ${response.status || 500}).`,
    );
  }

  const body = (await response.json()) as SignInApiResponse;
  if (!response.ok || body.success !== true || !body.user?.id) {
    throw new Error(body.error || body.message || 'Invalid email or password.');
  }

  return body.user.id;
}

export default function LoginPage() {
  const [searchParams, setSearchParams] = useState(() => new URLSearchParams());
  const requestedRedirect = searchParams.get('next') || searchParams.get('redirect') || '';
  const safeRedirect = validateRedirect(requestedRedirect, '');
  const builder = builderCustomerEntry(safeRedirect);
  const isProgramHolderLogin = safeRedirect.startsWith('/program-holder');
  const reason = searchParams.get('reason');
  const callbackError = searchParams.get('error');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setSearchParams(new URLSearchParams(window.location.search));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (callbackError === 'magic_link_expired') {
      setError(
        'That secure sign-in link has expired. Request a new link or sign in with your password.',
      );
    } else if (callbackError === 'magic_link_failed') {
      setError(
        'That secure sign-in link is invalid. Request a new link or sign in with your password.',
      );
    }
  }, [callbackError]);

  // An idle-timeout redirect must actually clear the Supabase browser session
  // before the user signs in again.
  useEffect(() => {
    if (reason !== 'idle') return;
    const supabase = createClient();
    void supabase.auth.signOut();
  }, [reason]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hydrated) return;
    setLoading(true);
    setError('');

    // Overall guard: never leave the form stuck on "Signing in…". If the
    // whole sign-in chain has not settled in 30s, release the button with a
    // retry message; an in-flight attempt that later succeeds still navigates.
    let settled = false;
    const slowTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      setError('Sign-in is taking too long. Please check your connection and try again.');
      setLoading(false);
    }, SIGN_IN_OVERALL_TIMEOUT_MS);

    try {
      // Sign in through the server route instead of directly from the browser.
      // lib/supabase/server.ts scopes Supabase auth cookies to
      // .elevateforhumanity.org, so a valid session survives role-based moves
      // between app, admin, and www subdomains. The API also applies the auth
      // rate limiter and request validation.
      const userId = await serverSignIn(email, password);
      const supabase = createClient();

      // Resolve the user's authoritative role before evaluating any requested
      // redirect. A historical login path could previously send students to
      // the Admin dashboard immediately after a successful login.
      const { data: profile, error: profileError } = await withSignInStepTimeout(
        supabase
          .from('profiles')
          .select('role, portal_type, onboarding_completed')
          .eq('id', userId)
          .maybeSingle(),
        'Loading your profile',
      );

      if (profileError) {
        throw new Error('Unable to load your profile. Please try again or contact support.');
      }

      if (!profile) {
        // A new customer may not yet have a learner profile. The builder owns
        // subscription and object authorization; profile absence is not enrollment.
        window.location.assign(builder?.destination || `${siteUrls.app}/onboarding/learner`);
        return;
      }

      const { data: roleRows, error: rolesError } = await withSignInStepTimeout(
        supabase.from('user_roles').select('roles(name)').eq('user_id', userId),
        'Verifying your portal access',
      );

      if (rolesError) {
        throw new Error('Unable to verify your portal access. Please try again.');
      }

      const secondaryRoles = (roleRows ?? [])
        .map((row) => (row as { roles?: { name?: unknown } | null }).roles?.name)
        .filter((role): role is string => typeof role === 'string');
      const effectiveRoles = Array.from(
        new Set([profile.role, ...secondaryRoles].filter(Boolean)),
      ) as string[];

      const requestedDestination = safeRedirect
        ? resolveRoleCompatiblePostLoginUrl(safeRedirect, profile.role, effectiveRoles)
        : '';
      const isSharedReturn = isSharedPostLoginDestination(requestedDestination);

      let destination: string;

      // Store checkout and Website Builder retain their deployed owner after login.
      // Their routes enforce the actual subscription and website ownership.
      if (isSharedReturn) {
        destination = requestedDestination;
      } else if (profile.role === 'employer' && profile.onboarding_completed !== true) {
        destination = `${siteUrls.app}/onboarding/employer`;
      } else if (safeRedirect) {
        // Honor an authorized, role-compatible destination from a specific
        // portal entry first. This prevents secondary learner grants from
        // hijacking employer/host-shop login into a student dashboard.
        destination = requestedDestination;
      } else if (['employer', 'sponsor', 'recruiter'].includes(profile.role)) {
        destination = resolveDashboardUrl(profile.role, effectiveRoles);
      } else if (APPRENTICE_ROLES.has(profile.role)) {
        // Resolve program context while keeping every apprenticeship on the
        // canonical /apprentice runtime. Non-Store redirects cannot override it.
        destination = await withSignInStepTimeout(
          resolveStudentHomePath(
            supabase,
            userId,
            typeof profile.portal_type === 'string' ? profile.portal_type : undefined,
          ),
          'Finding your dashboard',
        );
      } else if (['student', 'learner'].includes(profile.role) && !effectiveRoles.some(role => ['admin', 'super_admin'].includes(role))) {
        destination = await withSignInStepTimeout(
          resolveStudentHomePath(supabase, userId, profile.portal_type),
          'Finding your dashboard',
        );
      } else {
        // portal_type is retained as enrollment metadata, not as permission to
        // invent /portal/* routes. Role ownership determines the actual portal.
        destination = resolveDashboardUrl(profile.role, effectiveRoles);
      }

      window.location.assign(destination);
    } catch (caughtError) {
      // The overall guard may already have released the form with its own
      // message; do not overwrite it with a late error from the stale attempt.
      if (!settled) {
        const message =
          caughtError instanceof Error ? caughtError.message : 'Invalid email or password.';
        setError(message);
        setLoading(false);
      }
    } finally {
      settled = true;
      window.clearTimeout(slowTimer);
    }
  }

  const signupHref = safeRedirect
    ? `/signup?redirect=${encodeURIComponent(safeRedirect)}`
    : '/signup';

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-12">
      <section className="mx-auto w-full max-w-md rounded-2xl bg-white p-8 shadow-lg">
        <div className="mb-8 text-center">
          <p className="text-sm font-semibold uppercase tracking-wide text-blue-700">
            Elevate for Humanity
          </p>
          <h1 className="mt-2 text-3xl font-bold text-slate-950">
            {builder ? `${builder.name} Sign In` : isProgramHolderLogin ? 'Program Holder Login' : 'Student and Partner Login'}
          </h1>
          <p className="mt-3 text-sm text-slate-600">
            {builder ? `Sign in to continue to ${builder.name}. New customers can create an account below.` : isProgramHolderLogin
              ? 'Access onboarding, enrolled students, training records, documents, and payouts.'
              : 'Access courses, progress, credentials, apprenticeship records, and portal tools.'}
          </p>
        </div>

        {reason === 'idle' && !error ? (
          <div
            role="alert"
            className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
          >
            Your session expired due to inactivity. Please sign in again.
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mb-5 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          >
            {error}
          </div>
        ) : null}

        {/* Keep the name attributes: E2E login flows and password managers
            address these inputs by name, and an input with only an id is
            invisible to input[name="email"] selectors. */}
        <form onSubmit={handleSubmit} className="space-y-5" aria-busy={!hydrated || loading}>
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-semibold text-slate-900">
              Email address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              disabled={!hydrated || loading}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-4 py-3 text-slate-950 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-200 disabled:cursor-wait disabled:bg-slate-100"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-2 block text-sm font-semibold text-slate-900">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              disabled={!hydrated || loading}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-4 py-3 text-slate-950 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-200 disabled:cursor-wait disabled:bg-slate-100"
            />
          </div>

          <div className="flex justify-end">
            <Link
              href={
                isProgramHolderLogin
                  ? '/reset-password?portal=program-holder'
                  : '/reset-password'
              }
              className="text-sm font-semibold text-blue-700 hover:underline"
            >
              Forgot password?
            </Link>
          </div>

          <button
            type="submit"
            disabled={!hydrated || loading}
            className="w-full rounded-lg bg-blue-700 px-5 py-3 font-bold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {!hydrated ? 'Loading sign in…' : loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Need an account?{' '}
          <Link href={signupHref} className="font-semibold text-blue-700 hover:underline">
            Create one
          </Link>
        </p>

        <div className="mt-8 border-t border-slate-200 pt-6 text-center">
          <a
            href={siteUrls.adminLogin}
            className="text-sm font-semibold text-slate-800 hover:underline"
          >
            Staff and administrator login →
          </a>
        </div>
      </section>
    </main>
  );
}
