/**
 * Auth-js 2.89.0 truncates the Link header's page number to its first
 * digit. The inventory scanner always requests the full numeric page
 * explicitly; a parsed Link is only a continuity hint, never a cursor.
 */

/**
 * The terminal page's reported total disagreed with the number of users
 * the scan actually received. That disagreement is ambiguous: it can mean
 * the endpoint genuinely failed to deliver its own inventory — or it can
 * mean the inventory changed while it was being read. GoTrue computes
 * X-Total-Count and the page rows in separate statements over a live
 * table ordered by created_at with no tiebreaker, so on a busy project
 * (parallel CI jobs creating and removing Auth users throughout a scan
 * that can run for a minute or more) a single response can legitimately
 * report a total a few users larger than the tail it delivered, even
 * though the scan saw every user. scanQaAuthInventory therefore treats
 * this error as drift and restarts the scan; it only reaches the caller
 * when every attempt disagrees, which is a genuinely incomplete
 * inventory. The message is unchanged so existing log checks and tests
 * keep matching it.
 */
export class QaAuthInventoryIncompleteError extends Error {
  constructor() {
    super('QA cleanup incomplete Auth inventory');
    this.name = 'QaAuthInventoryIncompleteError';
  }
}

export function validateQaAuthInventoryPage(data, page, perPage, seenPages) {
  const expected = page + 1;
  const next = data.nextPage;
  const sdkTruncated = expected >= 10 && next === Number(String(expected)[0]);
  if (next != null && next !== expected && !sdkTruncated) {
    throw new Error('QA cleanup invalid Auth pagination');
  }
  if (data.users.length > perPage || (next != null && data.users.length === 0)) {
    throw new Error('QA cleanup invalid Auth inventory page size');
  }
  if (data.users.length) {
    const identity = data.users.map(user => user.id ?? user.email);
    if (identity.some(value => typeof value !== 'string' || !value)) {
      throw new Error('QA cleanup invalid Auth inventory identity');
    }
    const signature = JSON.stringify(identity.sort());
    if (seenPages.has(signature)) throw new Error('QA cleanup repeated Auth inventory page');
    seenPages.add(signature);
  }
  if (next == null && data.users.length < perPage) {
    if (Number.isSafeInteger(data.total) && data.total > (page - 1) * perPage + data.users.length) {
      throw new QaAuthInventoryIncompleteError();
    }
    return true;
  }
  return false;
}

/**
 * Page size and safety bound for a complete Auth inventory scan. A scan
 * always runs until validateQaAuthInventoryPage certifies the inventory
 * exhausted; the page bound exists only to stop a malfunctioning endpoint
 * from paging forever. At the default page size it covers one million
 * users — orders of magnitude beyond any real project inventory — so
 * cleanup correctness never depends on the accumulated fixture/orphan
 * population staying small.
 */
export const QA_AUTH_INVENTORY_PER_PAGE = 100;
export const QA_AUTH_INVENTORY_MAX_PAGES = 10_000;

/**
 * Enumerate the complete Auth inventory, invoking onUsers(users, page) for each
 * page in order. Resolves once the inventory is certified exhausted;
 * rejects on a persistent or non-retryable list error, on malformed/repeated pagination (via
 * validateQaAuthInventoryPage), or when the safety bound is exceeded.
 *
 * A pass whose terminal total disagrees with the delivered users is
 * restarted from page 1 (see QaAuthInventoryIncompleteError): on a live
 * project the count and the rows are not one snapshot, so one
 * disagreement is drift, not truncation. Only when every attempt
 * disagrees does the scan reject as incomplete. A retry re-delivers earlier
 * pages. Callers tracking pass-local state must reset it on page 1.
 */
export const QA_AUTH_INVENTORY_MAX_SCAN_ATTEMPTS = 3;

export async function scanQaAuthInventory(db, onUsers, {
  perPage = QA_AUTH_INVENTORY_PER_PAGE,
  maxPages = QA_AUTH_INVENTORY_MAX_PAGES,
  maxAttempts = QA_AUTH_INVENTORY_MAX_SCAN_ATTEMPTS,
} = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await scanQaAuthInventoryPass(db, onUsers, { perPage, maxPages });
      return;
    } catch (error) {
      if (!(error instanceof QaAuthInventoryIncompleteError) || attempt >= maxAttempts) throw error;
    }
  }
}

// The Auth SDK drops HTTP status when an error body is not JSON. Give its
// inventory parser a status-preserving error envelope, including for empty
// gateway responses. Other SDK operations keep their native responses.
export function qaAuthInventoryFetch(supabaseUrl, fetchImpl = globalThis.fetch) {
  const inventory = new URL(supabaseUrl.replace(/\/+$/, '') + '/auth/v1/admin/users');
  return async (input, init) => {
    const response = await fetchImpl(input, init);
    if (response.status < 400 || response.status > 599) return response;
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const url = new URL(input instanceof Request ? input.url : input);
    if (method.toUpperCase() !== 'GET' || url.origin !== inventory.origin || url.pathname !== inventory.pathname) {
      return response;
    }
    void response.body?.cancel().catch(() => {});
    return Response.json({message: 'Auth inventory read failed'}, {status: response.status});
  };
}

// Retry only transient reads, before delivering users to the ownership
// callback. Never retry permanent errors or accept malformed responses.
// Emit only sanitized numeric status/page/attempt, not provider bodies.
const QA_AUTH_READ_ATTEMPTS = 3;
const transientAuthRead = error => {
  const status = error?.status;
  return status === 408 || status === 429 ||
    (Number.isInteger(status) && status >= 500 && status <= 599) ||
    ((status == null || status === 0) && error?.name === 'AuthRetryableFetchError');
};
async function readQaAuthInventoryPage(db, page, perPage) {
  for (let attempt = 1; attempt <= QA_AUTH_READ_ATTEMPTS; attempt++) {
    let response;
    try {
      response = await db.auth.admin.listUsers({ page, perPage });
    } catch (error) {
      response = { error };
    }
    const error = response?.error;
    if (!error && Array.isArray(response?.data?.users)) return response.data;
    if (!error || !transientAuthRead(error) || attempt === QA_AUTH_READ_ATTEMPTS) {
      const status = Number.isInteger(error?.status) ? error.status : 'unknown';
      throw new Error(`QA cleanup could not verify Auth inventory (page=${page}, status=${status}, attempts=${attempt})`);
    }
    await new Promise(resolve => setTimeout(resolve, 250 * 2 ** (attempt - 1)));
  }
}

async function scanQaAuthInventoryPass(db, onUsers, { perPage, maxPages }) {
  const seenPages = new Set();
  for (let page = 1; page <= maxPages; page++) {
    const data = await readQaAuthInventoryPage(db, page, perPage);
    if (onUsers) await onUsers(data.users, page);
    if (validateQaAuthInventoryPage(data, page, perPage, seenPages)) return;
  }
  throw new Error('QA cleanup Auth inventory exceeded bounded verification limit');
}

