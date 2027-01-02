import { getSecret } from '@/lib/secrets';

// The dedicated Google Business Profile client wins; the shared Google
// OAuth client (sign-in / YouTube / Calendar) is the fallback, matching the
// order the authorize, callback, and token-refresh paths have always used.
const CLIENT_ID_KEYS = ['GOOGLE_BUSINESS_CLIENT_ID', 'GOOGLE_CLIENT_ID'] as const;
const CLIENT_SECRET_KEYS = ['GOOGLE_BUSINESS_CLIENT_SECRET', 'GOOGLE_CLIENT_SECRET'] as const;

async function firstConfigured(keys: readonly string[]) {
  for (const key of keys) {
    const value = (await getSecret(key))?.trim();
    if (value) return { key, value };
  }
  return { key: null, value: '' };
}

/** Resolve the Google Business OAuth client pair without exposing values. */
export async function getGoogleBusinessOAuthConfig() {
  const [clientId, clientSecret] = await Promise.all([
    firstConfigured(CLIENT_ID_KEYS),
    firstConfigured(CLIENT_SECRET_KEYS),
  ]);

  return { clientId, clientSecret };
}
