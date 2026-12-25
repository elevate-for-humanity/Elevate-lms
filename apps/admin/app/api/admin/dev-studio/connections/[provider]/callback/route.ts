import { NextRequest, NextResponse } from 'next/server';
import { apiRequireDevStudio } from '@/lib/devstudio/api-auth';
import { connectionCallbackPath, connectionReturnUrl } from '@/lib/connections/redirect';
import { completeConnection } from '@/lib/connections/service';
import { isConnectionProvider } from '@/lib/connections/providers';
import { ConnectionError } from '@/lib/connections/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/admin/dev-studio/connections/[provider]/callback
 *
 * The OAuth redirect target registered with each provider app. The
 * provider returns the user here with ?code&state; the state is
 * HMAC-verified and bound to this session's user before any token
 * exchange happens. Every outcome lands back on the integrations
 * surface with the result in the query string — success names the
 * provider, failure names the stable error code. Nothing about the
 * token is ever put in a URL.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;
  const callbackPath = isConnectionProvider(provider)
    ? connectionCallbackPath(provider)
    : undefined;
  const back = (query: string) =>
    NextResponse.redirect(connectionReturnUrl(callbackPath, `/integrations?${query}`));

  if (!isConnectionProvider(provider)) return back('connection_error=CONNECTION_PROVIDER_UNKNOWN');

  const auth = await apiRequireDevStudio(request);
  if (auth.error) return back('connection_error=CONNECTION_SESSION_REQUIRED');

  const code = request.nextUrl.searchParams.get('code');
  const state = request.nextUrl.searchParams.get('state');
  const providerError = request.nextUrl.searchParams.get('error');
  if (providerError) return back('connection_error=CONNECTION_PROVIDER_DENIED');
  if (!code || !state) return back('connection_error=CONNECTION_CALLBACK_INCOMPLETE');

  try {
    await completeConnection({
      provider,
      code,
      state,
      sessionUserId: auth.userId,
    });
    return back(`connected=${provider}`);
  } catch (err) {
    if (err instanceof ConnectionError) return back(`connection_error=${err.code}`);
    return back('connection_error=CONNECTION_CALLBACK_FAILED');
  }
}
