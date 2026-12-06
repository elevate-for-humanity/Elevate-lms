import { isAuthRetryableFetchError, type AuthError } from '@supabase/supabase-js';

export { isAuthRetryableFetchError };

export function isTemporaryAuthVerificationError(error: AuthError | null | undefined): boolean {
  if (!error) return false;
  const status = error.status ?? 0;
  return isAuthRetryableFetchError(error) || status === 408 || status === 429 || (status >= 500 && status < 600);
}

/** Let the page's retry boundary keep the current URL when identity cannot be verified. */
export function throwIfAuthVerificationUnavailable(error: AuthError | null | undefined): void {
  if (isTemporaryAuthVerificationError(error)) throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
}
