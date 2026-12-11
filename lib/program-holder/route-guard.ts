/**
 * PROGRAM HOLDER ROUTE GUARD
 *
 * Reusable function to protect program holder routes.
 * Call this at the top of any protected page component.
 */

import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { getProgramHolderOnboardingStatus } from './onboarding-status';

/**
 * Protect a program holder route
 *
 * Checks authentication, role, and onboarding completion.
 * Redirects to appropriate page if any check fails.
 *
 * @throws Redirects if not authorized
 */
export async function requireProgramHolderAccess(): Promise<void> {
  const supabase = await createClient();

  // Check authentication. Session resolution goes through the shared
  // resolver: an expired access token with a valid refresh token
  // authenticates instead of redirecting to /login, and a temporary
  // verification failure throws so the page's retry boundary renders
  // the unavailable state instead of logging the user out.
  const session = await getVerifiedUser(supabase);

  if (session.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }

  const user = session.user;

  if (!user) {
    redirect('/login?redirect=/program-holder/dashboard');
  }

  // Check onboarding status
  const status = await getProgramHolderOnboardingStatus(user.id);

  if (!status.onboardingComplete) {
    redirect(status.nextStepRoute || '/program-holder/onboarding');
  }
}

/**
 * Get program holder user ID (with checks)
 *
 * @returns User ID if authorized, redirects otherwise
 */
export async function getProgramHolderUserId(): Promise<string> {
  await requireProgramHolderAccess();

  const supabase = await createClient();
  const session = await getVerifiedUser(supabase);

  return session.user!.id; // Safe because requireProgramHolderAccess ensures user exists
}
