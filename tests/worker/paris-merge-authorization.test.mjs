import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The signed protected-merge workflow must not trust its own dispatch inputs.
// authorizeParisProtectedMerge proves the requested PR and head match the
// durable repair record while the repair is awaiting merge. These assertions
// pin the contract so the guard cannot be silently weakened.
const source = readFileSync(new URL('../../lib/ai/runtime/code-repair.ts', import.meta.url), 'utf8');

test('merge authorization compares the requested PR and head to the repair record', () => {
  const fn = source.slice(source.indexOf('export async function authorizeParisProtectedMerge'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  assert.match(body, /recorded\.number\)!==prNumber/, 'must reject a PR that is not the recorded one');
  assert.match(body, /recorded\.headSha\)!==expectedHeadSha/, 'must reject a head that was not validated');
  assert.match(body, /row\?\.status!=='validating'/, 'must require the repair to be awaiting a merge');
  assert.match(body, /authorized:reasons\.length===0/, 'must fail closed on any reason');
});

test('merge result validates the provider run and atomically records the exact intended PR/head with bounded reasons', () => {
  const body = source.slice(source.indexOf('export async function recordParisMergeResult'), source.indexOf('export async function publishParisRepair'));
  const route = readFileSync(new URL('../../apps/admin/app/api/cron/paris-code-repair/route.ts', import.meta.url), 'utf8');
  const sql = readFileSync(new URL('../../supabase/migrations/20261204115500_version_paris_repair_ledger.sql', import.meta.url), 'utf8');
  assert.match(route, /!Number\.isSafeInteger\(body\.runId\)\|\|body\.runId<1/, 'reject malformed run IDs at ingress');
  assert.match(route, /reasons:Array\.isArray\(body\.reasons\)\?body\.reasons\.slice\(0,8\)\.map\(String\)/, 'bound reasons before calling the recorder');
  assert.match(body, /gh\('\/actions\/runs\/'\+result\.runId\)/);
  assert.match(body, /run\.path!=='\.github\/workflows\/paris-protected-merge\.yml'\|\|run\.event!=='workflow_dispatch'\|\|\s*run\.head_branch!=='main'/);
  assert.match(body, /db\.rpc\('record_exact_paris_merge_receipt_v1',\{\s*p_id:id,p_pr_number:result\.prNumber,p_head_sha:result\.expectedHeadSha,p_run_id:result\.runId,/);
  assert.match(sql, /protectedMergeRequest'->>'prNumber' is distinct from p_pr_number::text/);
  assert.match(sql, /protectedMergeRequest'->>'headSha' is distinct from p_head_sha/);
  assert.match(sql, /previous->>'runId' is not null and previous->>'runId' <> p_run_id::text then return false/);
  assert.match(sql, /jsonb_build_object\('runId',p_run_id,'prNumber',p_pr_number,'headSha',p_head_sha\)/, 'persist the bound run, PR, and head');
  assert.match(sql, /jsonb_set\(coalesce\(verification,'\{\}'::jsonb\),'\{protectedMergeResult\}',receipt,true\)/, 'do not replace unrelated release evidence');
});

test('the merge workflow driver authorizes before any GitHub write', () => {
  const driver = readFileSync(new URL('../../scripts/paris-protected-merge.mjs', import.meta.url), 'utf8');
  const authorizeAt = driver.indexOf('await authorizeMerge()');
  const approveAt = driver.indexOf("event: 'APPROVE'");
  const mergeAt = driver.indexOf('/merge`');
  assert.ok(authorizeAt > 0, 'the driver must call authorizeMerge');
  assert.ok(authorizeAt < approveAt, 'authorization must precede the approval');
  assert.ok(authorizeAt < mergeAt, 'authorization must precede the merge');
  assert.match(driver, /report\('merge-authorize'/, 'the driver must request authorization');
  // Every report call the Admin authority receives must carry the workflow run
  // id. The Admin route rejects any repair report without a safe-integer runId
  // before dispatch, so a report missing it fails the whole phase (this exact
  // omission previously made every protected merge fail authorization).
  const reports = driver.match(/report\('(merge-authorize|merge-result)'[^\n]*/g) ?? [];
  assert.ok(reports.length >= 6, 'expected the authorize and merge-result reports');
  for (const call of reports) assert.match(call, /runId:/, 'every Admin report must include runId: ' + call);
});
