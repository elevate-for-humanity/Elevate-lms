#!/usr/bin/env node
// Dry run by default. --apply records decisions for the enabled admin owner.
// Only the signed monitor can verify branch heads and stage a retry.
import {pathToFileURL} from 'node:url';
import {
  applyBlockedRepairDispositions,
  automaticBacklogDispositionAuthorization, backlogPolicyOwner,
} from '../lib/ai/runtime/repair-backlog-disposition.mjs';

/** Columns the classifier reads. Keep in step with classifyBlockedRepair. */
export const BLOCKED_REPAIR_COLUMNS =
  'id,actor_id,ledger_revision,status,error_code,attempt_count,attempt_history,candidate,verification,release_sha,source_job_id,created_at,updated_at,goal';

export async function readBlockedRepairs(db, {limit = 5000} = {}) {
  const rows = [];
  let cursor = null;
  while (rows.length < limit) {
    let query = db.from('paris_code_repairs').select(BLOCKED_REPAIR_COLUMNS, {count: 'exact'})
      .eq('status', 'blocked').order('id', {ascending: true}).limit(Math.min(100, limit - rows.length));
    if (cursor) query = query.gt('id', cursor);
    const {data, error, count} = await query;
    if (error) throw error;
    if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < data.length || (count && !data.length))
      throw Error('PARIS_BACKLOG_SCAN_INCOMPLETE');
    if (rows.length + count > limit) throw Error('PARIS_BACKLOG_SCAN_LIMIT');
    for (const row of data) {
      if (!row.id || (cursor && row.id <= cursor)) throw Error('PARIS_BACKLOG_SCAN_ORDER');
      rows.push(row);
      cursor = row.id;
    }
    if (count === data.length) return rows;
  }
  throw Error('PARIS_BACKLOG_SCAN_LIMIT');
}

export async function runParisRepairBacklogApply({db, apply = false, now = new Date().toISOString(), actor} = {}) {
  const rows = await readBlockedRepairs(db);
  const authorization = apply
    ? automaticBacklogDispositionAuthorization({now, actor: actor ?? await backlogPolicyOwner(db)})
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
  emitBacklogReport(report);
}

// Schedulers pipe stdout. Allow pending writes to finish even on failure.
export function emitBacklogReport(report) {
  console.log(JSON.stringify(report, null, 2));
  if (report.fatalError || report.recordErrors?.length > 0 || report.requeueError) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && !process.env.NODE_TEST_CONTEXT) {
  main().catch((error) => {
    // Do not publish provider/credential-bearing exception messages or invent counts.
    const message = error instanceof Error ? error.message : '';
    const known = new Set(['PARIS_BACKLOG_SCAN_INCOMPLETE','PARIS_BACKLOG_SCAN_LIMIT','PARIS_BACKLOG_SCAN_ORDER',
      'PARIS_BACKLOG_POLICY_DISABLED','PARIS_AUTOPILOT_OWNER_AUTHORITY_REQUIRED','PARIS_BACKLOG_OWNER_MISMATCH']);
    emitBacklogReport({mode: process.argv.includes('--apply') ? 'apply' : 'dry-run',
      fatalError: known.has(message) ? message : 'PARIS_BACKLOG_EXECUTION_FAILED'});
  });
}
