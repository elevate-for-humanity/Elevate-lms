import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { connectionReturnUrl } from '@/lib/connections/redirect';
import { completeConnection } from '@/lib/connections/service';
import { isConnectionProvider } from '@/lib/connections/providers';
import { ConnectionError } from '@/lib/connections/types';
import { ensureInvictaWorkspace } from '@/lib/invicta/provisioning';
import { getInvictaTakeAway } from '@/lib/invicta/take-away';
import { resumeWaitingInvictaJobs } from '@/lib/invicta/direct-job';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/apps/invicta/connections/[provider]/callback
 *
 * The OAuth redirect target registered with each provider app for the
 * customer-facing Invicta flow. The provider returns the user here
 * with ?code&state; the state is HMAC-verified and bound to this
 * session's user before any token exchange happens. Every outcome
 * lands back on the Invicta studio workspace section with the result
 * in the query string — success names the provider, failure names the
 * stable error code. Nothing about the token is ever put in a URL.
 * A browser OAuth return cannot use a JSON 401, so a missing session
 * redirects with CONNECTION_SESSION_REQUIRED instead.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;
  const callbackPath = `/api/apps/invicta/connections/${provider}/callback`;
  const back = (query: string) =>
    NextResponse.redirect(connectionReturnUrl(callbackPath, `/apps/invicta/studio?${query}#workspace`));

  if (!isConnectionProvider(provider)) return back('connection_error=CONNECTION_PROVIDER_UNKNOWN');

  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  const user = verifiedSession.user;
  if (verifiedSession.status === 'verification_unavailable' || !user?.id) {
    return back('connection_error=CONNECTION_SESSION_REQUIRED');
  }

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const providerError = request.nextUrl.searchParams.get('error');
  if (providerError) return back('connection_error=CONNECTION_PROVIDER_DENIED');
  if (!code || !state) return back('connection_error=CONNECTION_CALLBACK_INCOMPLETE');

  // Take-away gate (owner rulings, Dec 28, 2026): a connection must
  // not COMPLETE for an account that holds no take-away — e.g. a
  // flow started before the gate existed, or before a downgrade.
  // Starting is gated in the start route; completing is gated here,
  // so no path around the pair exists. Disconnect stays ungated: it
  // only ever removes take-away.
  try {
    const gateDb = await requireAdminClient();
    const takeAway = await getInvictaTakeAway(user.id, gateDb as never).catch(() => null);
    if (!takeAway?.allowed) return back('connection_error=TAKEAWAY_REQUIRES_PRO_OR_BUSINESS');
  } catch {
    return back('connection_error=TAKEAWAY_REQUIRES_PRO_OR_BUSINESS');
  }

  try {
    await completeConnection({
      provider,
      code,
      state,
      sessionUserId: user.id,
      callbackPath,
    });
    // Best-effort: a fresh connection may let provisioning advance
    // (create the customer's repo / project). It never fails the
    // redirect — ensureInvictaWorkspace itself never throws, and any
    // failure here is swallowed for the same reason.
    try {
      const db = await requireAdminClient();
      await ensureInvictaWorkspace(db, user.id, 'connection');
      // A completed connection may make the workspace ready: pick up
      // any jobs that were parked waiting for exactly this connection.
      await resumeWaitingInvictaJobs(db, user.id).catch(() => undefined);
    } catch {
      // Provisioning is recorded/best-effort; the connection succeeded.
    }
    return back(`connected=${provider}`);
  } catch (err) {
    if (err instanceof ConnectionError) return back(`connection_error=${err.code}`);
    return back('connection_error=CONNECTION_CALLBACK_FAILED');
  }
}
