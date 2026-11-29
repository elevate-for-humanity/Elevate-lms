/**
 * Auth-js 2.89.0 truncates the Link header's page number to its first
 * digit. The inventory scanner always requests the full numeric page
 * explicitly; a parsed Link is only a continuity hint, never a cursor.
 */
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
      throw new Error('QA cleanup incomplete Auth inventory');
    }
    return true;
  }
  return false;
}
