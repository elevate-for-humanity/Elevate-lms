import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const sql = readFileSync(new URL('../../supabase/migrations/20261204120000_atomic_studio_checkpoint_revisions.sql', import.meta.url), 'utf8');
const fn = name => {
  const start = sql.indexOf('create or replace function public.' + name + '(');
  assert.ok(start >= 0, name);
  return sql.slice(start, sql.indexOf('$$;', start));
};
const locate = (s, chain) => {
  let previous = 0;
  for (const token of chain) {
    const next = s.indexOf(token, previous);
    assert.ok(next >= previous, token);
    previous = next + token.length;
  }
};
test('claim, original bind and reconciliation bump only after their authoritative guards', () => {
  locate(fn('claim_studio_run_step_atomic_v1'), [
    'for update', 'v_run.checkpoint_version is distinct from p_expected_version',
    "status in ('pending','ready')", 'if not found then return null',
    'checkpoint_version = v_run.checkpoint_version + 1',
  ]);
  locate(fn('bind_original_studio_task_v1'), [
    'for update', 'return to_jsonb(saved);', 'STUDIO_ORIGINAL_TASK_NOT_PROVEN_ABSENT',
    'update public.studio_run_steps', 'checkpoint_version=run.checkpoint_version+1',
  ]);
  locate(fn('reconcile_studio_task_snapshot_v1'), [
    'for update', 'task.execution_token is distinct from p_expected_token',
    "if step.output->>'projection_key'=observed_key then return false",
    'update public.studio_run_steps', 'checkpoint_version=run.checkpoint_version+1',
  ]);
});
test('only service_role can use the owned v2 contracts', () => {
  for (const signature of [
    'claim_studio_run_step_atomic_v2(uuid,uuid,uuid,uuid,integer)',
    'load_studio_plan_checkpoint_v2(uuid,uuid,text)',
    'project_studio_plan_checkpoint_v2(uuid,uuid,uuid,integer,integer,jsonb,boolean,jsonb)',
  ]) {
    assert.ok(sql.includes('revoke all on function public.' + signature + ' from public,anon,authenticated'));
    assert.ok(sql.includes('grant execute on function public.' + signature + ' to service_role'));
  }
  assert.match(fn('load_studio_plan_checkpoint_v2'), /t\.user_id=p_user_id[\s\S]*t\.tenant_id is not distinct from p_tenant_id/);
  assert.match(fn('claim_studio_run_step_atomic_v2'), /r\.user_id is distinct from p_user_id[\s\S]*r\.organization_id is distinct from p_tenant_id/);
});
test('the projector pins graph, stored content and current bound task before writing', () => {
  locate(fn('project_studio_plan_checkpoint_v2'), [
    'for update', 'r.checkpoint_version is distinct from p_expected_version',
    "snapshot->>'content_revision')::integer is distinct from p_expected_content_revision",
    'for update of t', 'observed is distinct from p_task_guard',
    'return public.project_studio_plan_checkpoint_v1',
  ]);
  assert.match(fn('project_studio_plan_checkpoint_v1'), /planner_content_revision',r\.checkpoint_version\+1/);
  assert.match(fn('load_studio_plan_checkpoint_v2'), /coalesce\(m\.content,m\.value\)/);
  assert.match(fn('load_studio_plan_checkpoint_v1'), /coalesce\(\(snapshot->>'content_revision'\)::integer,0\)/);
});
