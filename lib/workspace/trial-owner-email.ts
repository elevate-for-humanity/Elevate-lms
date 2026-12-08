import 'server-only';
import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { strictRateLimit } from '@/lib/rate-limit';

export const TRIAL_OWNER_RETURN_PATH = '/store/trial?resume=1';
const CALLBACK = `https://www.elevateforhumanity.org/auth/callback?next=${encodeURIComponent(TRIAL_OWNER_RETURN_PATH)}`;
const attempts = new Map<string, { count: number; reset: number }>();

/** Email ownership comes only from the Auth server, never caller-supplied IDs or metadata. */
export async function verifiedTrialOwner(email: string) {
  const session = await createClient();
  const verified = await getVerifiedUser(session);
  const user = verified.user;
  const error = verified.error;
  if (error || !user || user.is_anonymous || !user.email_confirmed_at ||
      user.email?.trim().toLowerCase() !== email.trim().toLowerCase()) return null;
  return user;
}

async function allowEmailSend(email: string) {
  const key = `trial-owner-email:${createHash('sha256').update(email).digest('hex')}`;
  try {
    const limiter = strictRateLimit.get();
    if (limiter) return (await limiter.limit(key)).success;
  } catch { /* A bounded local fallback also covers the distributed limiter outage. */ }
  const now = Date.now();
  for (const [key, value] of attempts) if (value.reset <= now) attempts.delete(key);
  const current = attempts.get(key);
  if (!current) {
    if (attempts.size >= 5000) return false;
    attempts.set(key, { count: 1, reset: now + 3600000 });
    return true;
  }
  if (current.count >= 3) return false;
  current.count += 1;
  return true;
}

/** Native Auth delivers the credential to the mailbox; its response is never forwarded. */
export async function requireTrialOwnerMailbox(request: NextRequest, email: string): Promise<NextResponse | null> {
  if (await verifiedTrialOwner(email)) return null;
  const limited = await applyRateLimit(request, 'auth');
  if (limited) return limited;
  if (!(await allowEmailSend(email.trim().toLowerCase()))) {
    return NextResponse.json({ error: 'Please wait before requesting another verification email.' }, { status: 429 });
  }
  const session = await createClient();
  const { error } = await session.auth.signInWithOtp({
    email: email.trim().toLowerCase(),
    options: { shouldCreateUser: true, emailRedirectTo: CALLBACK },
  });
  if (error) return NextResponse.json({ error: 'The verification email could not be sent. Please try again.' }, { status: error.status === 429 ? 429 : 503 });
  return NextResponse.json({
    ok: true, requiresEmailVerification: true, onboardingComplete: false,
    returnUrl: TRIAL_OWNER_RETURN_PATH,
    message: 'Check your email and follow the sign-in link, then continue your trial setup.',
  }, { status: 202, headers: { 'Cache-Control': 'private, no-store' } });
}
