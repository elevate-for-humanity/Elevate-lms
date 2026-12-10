#!/usr/bin/env node
/**
 * Read-only PARIS repair-ledger counts for coordinators (2026-12-10).
 *
 * The repair ledger is public.paris_code_repairs in Supabase project
 * cuxzzpsyufcewtmicszk (there is no paris_repair_tasks table anywhere
 * in this repo or its migrations). This script reads counts by status
 * straight from PostgREST with the service-role key from the
 * environment — no browser session, no admin login, no writes.
 *
 *   SUPABASE_URL=https://cuxzzpsyufcewtmicszk.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/paris-repair-ledger-counts.mjs
 *
 * "uncertain-certified" is not a stored status: it counts rows whose
 * status is 'verified' but whose verification record does NOT carry a
 * passing completion-evidence gate verdict — rows that read certified
 * on the status label alone. certifiedRepairSha() in
 * lib/ai/runtime/repair-certification.mjs is the stricter reader; this
 * count is the quick coordinator view of that gap.
 */

const STATUSES = [
  'queued', 'dispatched', 'patching', 'validating', 'deploying',
  'verifying', 'verified', 'blocked',
];

export function isUncertainCertified(row) {
  return row?.status === 'verified' &&
    row?.verification?.completionEvidence?.complete !== true;
}

export async function readLedgerCounts({ request = fetch, env = process.env } = {}) {
  const base = String(env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const counts = {};
  for (const status of STATUSES) {
    const response = await request(
      `${base}/rest/v1/paris_code_repairs?select=id&status=eq.${status}`,
      { headers: { ...headers, Prefer: 'count=exact', Range: '0-0' } },
    );
    if (!response.ok) throw new Error(`PARIS_LEDGER_COUNT_HTTP_${response.status}:${status}`);
    const range = response.headers.get('content-range') ?? '';
    counts[status] = Number(range.split('/')[1] ?? NaN);
    if (!Number.isSafeInteger(counts[status])) throw new Error(`PARIS_LEDGER_COUNT_INVALID:${status}`);
  }
  const verified = await request(
    `${base}/rest/v1/paris_code_repairs?select=status,verification&status=eq.verified&limit=5000`,
    { headers },
  );
  if (!verified.ok) throw new Error(`PARIS_LEDGER_VERIFIED_HTTP_${verified.status}`);
  const rows = await verified.json();
  if (Array.isArray(rows) && rows.length >= 5000) throw new Error('PARIS_LEDGER_VERIFIED_SCAN_LIMIT');
  counts['uncertain-certified'] = (rows ?? []).filter(isUncertainCertified).length;
  // The ledger has no 'failed' status: a repair that cannot proceed is
  // 'blocked' (terminal failure disposition). 'failed' is an ai_tasks
  // status, not a repair-ledger one — reported as null, never aliased.
  counts.failed = null;
  return counts;
}

if (import.meta.url === `file://${process.argv[1]}` && !process.env.NODE_TEST_CONTEXT) {
  readLedgerCounts()
    .then((counts) => { console.log(JSON.stringify(counts, null, 2)); })
    .catch((error) => { console.error(error.message); process.exit(1); });
}
