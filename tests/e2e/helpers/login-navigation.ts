// Only a failed pre-credential GET against a local Next.js dev server may
// be retried. Never replay a submission, retry a production navigation, or
// turn a bad HTTP response into a successful one.
const LOCAL_CONNECTION_FAILURE =
  /ERR_CONNECTION_(?:REFUSED|RESET|CLOSED)|ECONNREFUSED|ECONNRESET|ERR_EMPTY_RESPONSE|ERR_INCOMPLETE_CHUNKED_ENCODING/i;

function isLocalDevConnectionFailure(base: string, error: unknown): boolean {
  const url = new URL(base);
  return url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
    LOCAL_CONNECTION_FAILURE.test(error instanceof Error ? error.message : String(error));
}

export async function navigateLoginWithRecovery<T>(
  base: string,
  navigate: () => Promise<T>,
  waitUntilReady: () => Promise<boolean>,
): Promise<T> {
  try {
    return await navigate();
  } catch (error) {
    if (!isLocalDevConnectionFailure(base, error)) throw error;
    if (!(await waitUntilReady())) throw error;
    // One retry after the existing bounded application-readiness probe.
    return navigate();
  }
}
