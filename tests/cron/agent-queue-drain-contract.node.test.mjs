import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync('.github/workflows/cron-scheduler.yml', 'utf8');
const route = readFileSync('apps/admin/app/api/cron/agent-queue-drain/route.ts', 'utf8');
const runner = readFileSync('lib/autopilot/agent-queue-drain.ts', 'utf8');
const tick = readFileSync('lib/autopilot/platform-autopilot.ts', 'utf8');
const trigger = readFileSync('lib/autopilot/agent-queue-trigger.ts', 'utf8');
const taskRunner = readFileSync('lib/devstudio/os/task-runner.ts', 'utf8');
const unifiedRoute = readFileSync('apps/admin/app/api/admin/workflows/unified/route.ts', 'utf8');
const migration = readFileSync(
  'supabase/migrations/20261213180000_ai_tasks_insert_drain_trigger.sql',
  'utf8',
);
// Slice the queue-processors job alone (it ends where the manual
// agent-queue-drain section begins) and the manual job alone.
const queueProcessors = workflow
  .split('queue-processors:\n')[1]
  ?.split('\n  # ── Manual only: agent queue drain')[0];
assert.ok(queueProcessors, 'Queue processors job must exist');
const manualDrainJob = workflow
  .split('\n  agent-queue-drain:\n')[1]
  ?.split('  # ── Daily 8 AM')[0];
assert.ok(manualDrainJob, 'Manual agent-queue-drain job must exist');

test('agent queue drain route is a GET route that fails closed without the cron secret', () => {
  assert.match(route, /export const GET = withRuntime\(_GET\)/);
  assert.match(route, /if \(!cronSecret \|\| authHeader !== `Bearer \$\{cronSecret\}`\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /runAgentQueueDrain\(db\)/);
});

test('the runner drains Lizzy, the unified surface, and stale Studio recovery in isolated stages', () => {
  assert.match(runner, /drainLizzyQueue\(createSupabaseLizzyStore\(db\), \{\}, 10\)/);
  assert.match(runner, /drainUnifiedTasks\(db, deps, 5\)/);
  assert.match(runner, /recoverStaleAiTasks\(db\)/);
});

test('the daily autopilot tick runs the same shared drain runner as a backstop (one implementation)', () => {
  assert.match(tick, /runAgentQueueDrain\(db\)/);
  assert.doesNotMatch(tick, /drainUnifiedTasks\(db, \{\}, 5\)/);
});

test('queue processors no longer invoke the agent queue drain — the queue does not ride the 5-minute schedule', () => {
  assert.doesNotMatch(queueProcessors, /api\/cron\/agent-queue-drain/);
  assert.doesNotMatch(queueProcessors, /agent_queue_drain/);
  assert.doesNotMatch(queueProcessors, /inputs\.job == 'agent-queue-drain'/);
  // The 5-minute schedule itself remains for the other processors.
  assert.match(workflow, /cron: '\*\/5 \* \* \* \*'/);
  assert.match(queueProcessors, /github\.event\.schedule == '\*\/5 \* \* \* \*'/);
});

test('agent-queue-drain remains a manual workflow_dispatch job that fires the drain by hand', () => {
  assert.match(workflow, /- agent-queue-drain/);
  assert.match(manualDrainJob, /github\.event_name == 'workflow_dispatch' && github\.event\.inputs\.job == 'agent-queue-drain'/);
  assert.match(manualDrainJob, /-X GET "\$ADMIN_URL\/api\/cron\/agent-queue-drain"/);
  assert.match(manualDrainJob, /-H "Authorization: Bearer \$CRON_SECRET"/);
  // Manual means manual: the job carries no schedule trigger.
  assert.doesNotMatch(manualDrainJob, /event_name == 'schedule'/);
});

test('the in-process event trigger fires the shared runner and coalesces concurrent fires', () => {
  assert.match(trigger, /runAgentQueueDrain/);
  assert.match(trigger, /export function createAgentQueueTrigger/);
  assert.match(trigger, /export function fireAgentQueueDrain/);
  assert.match(trigger, /rerunRequested = true/);
});

test('the creation paths fire the trigger after inserting a task row', () => {
  assert.match(taskRunner, /agent-queue-trigger/);
  assert.match(taskRunner, /fireAgentQueueDrainAfterCreate\(db\)/);
  assert.match(unifiedRoute, /fireAgentQueueDrain\(db\)/);
});

test('the database trigger wakes the drain on insert for claimable rows, with vault-wired auth and no schedule', () => {
  assert.match(migration, /create trigger ai_tasks_agent_queue_drain_on_insert/);
  assert.match(migration, /after insert on public\.ai_tasks/);
  assert.match(migration, /net\.http_get\(/);
  assert.match(migration, /https:\/\/admin\.elevateforhumanity\.org\/api\/cron\/agent-queue-drain/);
  assert.match(migration, /public\.get_platform_secret\('CRON_SECRET'\)/);
  assert.match(migration, /new\.agent_type in \('UNIFIED', 'LIZZY'\)/);
  assert.match(migration, /new\.status in \('queued', 'planning'\)/);
  // A wake-up failure must never fail the insert that caused it.
  assert.match(migration, /exception when others then/);
  // The queue's wake-up is an event, not a schedule: no pg_cron job.
  assert.doesNotMatch(migration, /cron\.schedule\(/);
});
