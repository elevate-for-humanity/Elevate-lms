#!/usr/bin/env node
/**
 * Authorized operations routine for the blocked PARIS repair backlog
 * (2026-12-12). This is the production consumer for
 * planBlockedRepairDispositions in lib/ai/runtime/repair-backlog-disposition.mjs:
 * until now the classifier had no caller and applyBlockedRepairDispositions
 * was read-only, so no routine could record dispositions or requeue the
 * backlog as one authorized operation.
 *
 * What one run does (see triage spec, paris-ledger-clearing §2.4a):
 *   1. reads every blocked row of public.paris_code_repairs service-side;
 *   2. plans dispositions with the paris-backlog-disposition-v1 classifier;
 *   3. records each applicable disposition on its row as
 *      verification.backlogDisposition (idempotent — re-runs are no-ops
 *      for rows already carrying the same disposition);
 *   4. calls public.requeue_fixed_paris_repairs(text[]) exactly once with
 *      the distinct error_codes of the requeue-eligible rows (the function
 *      itself refuses while a repair is active and preserves attempt_count);
 *   5. prints the run report as its evidence: plan counts, recorded count,
 *      the requeue code set, rows actually requeued, and the authorization
 *      record.
 *
 * Authorization: default mode is a dry run — it prints the plan and writes
 * nothing. `--apply` mints the recorded automatic authorization under
 * Elizabeth Greene's Dec 10 automatic-approval policy for corrective
 * repairs (approval recorded as automatic, with this report as its
 * evidence) and passes it explicitly to the apply routine. There is no
 * other way to open the apply path: the routine validates the record's
 * exact shape.
 *
 *   SUPABASE_URL=https://cuxzzpsyufcewtmicszk.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=... \
 *   node scripts/paris-repair-backlog-apply.mjs [--apply]
 *
 * Exit code is 1 when any disposition write failed or the requeue call
 * errored, so a scheduler cannot mistake a partial run for a clean one.
 */
import {pathToFileURL} from 'node:url';
import {
  applyBlockedRepairDispositions,
  automaticBacklogDispositionAuthorization,
} from '../lib/ai/runtime/repair-backlog-disposition.mjs';

/** Columns the classifier reads. Keep in step with classifyBlockedRepair. */
export const BLOCKED_REPAIR_COLUMNS =
  'id,status,error_code,attempt_count,attempt_history,candidate,verification,release_sha,source_job_id,created_at,updated_at';

export async function readBlockedRepairs(db, {limit = 5000} = {}) {
  const {data, error} = await db.from('paris_code_repairs')
    .select(BLOCKED_REPAIR_COLUMNS)
    .eq('status', 'blocked')
    .order('created_at', {ascending: true})
    .order('id', {ascending: true})
    .limit(limit);
  if (error) throw error;
  if (Array.isArray(data) && data.length >= limit) throw new Error('PARIS_BACKLOG_SCAN_LIMIT');
  return data ?? [];
}

export async function runParisRepairBacklogApply({db, apply = false, now = new Date().toISOString(), actor} = {}) {
  const rows = await readBlockedRepairs(db);
  const authorization = apply
    ? automaticBacklogDispositionAuthorization({now, ...(actor ? {actor} : {})})
    : null;
  const report = await applyBlockedRepairDispositions(db, rows, {authorization, now});
  return {...report, blockedRows: rows.length, mode: apply ? 'apply' : 'dry-run'};
}

async function main() {
  const apply = process.argv.includes('--apply');
  const base = String(process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const {createClient} = await import('@supabase/supabase-js');
  const db = createClient(base, key, {auth: {persistSession: false, autoRefreshToken: false}});
  const report = await runParisRepairBacklogApply({db, apply});
  console.log(JSON.stringify(report, null, 2));
  if (report.recordErrors.length > 0 || report.requeueError) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && !process.env.NODE_TEST_CONTEXT) {
  main().catch((error) => { console.error(error.message ?? error); process.exit(1); });
}
