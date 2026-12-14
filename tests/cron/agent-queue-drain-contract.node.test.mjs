import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync('.github/workflows/cron-scheduler.yml', 'utf8');
const route = readFileSync('apps/admin/app/api/cron/agent-queue-drain/route.ts', 'utf8');
const runner = readFileSync('lib/autopilot/agent-queue-drain.ts', 'utf8');
const tick = readFileSync('lib/autopilot/platform-autopilot.ts', 'utf8');
const queueProcessors = workflow.split('queue-processors:\n')[1]?.split('  # ── Daily 8 AM')[0];
assert.ok(queueProcessors, 'Queue processors job must exist');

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

test('the daily autopilot tick runs the same shared drain runner (one implementation, two triggers)', () => {
  assert.match(tick, /runAgentQueueDrain\(db\)/);
  assert.doesNotMatch(tick, /drainUnifiedTasks\(db, \{\}, 5\)/);
});

test('queue processors invoke the agent queue drain on the every-5-minutes cadence', () => {
  assert.match(queueProcessors, /github\.event\.schedule == '\*\/5 \* \* \* \*'/);
  assert.match(queueProcessors, /-X GET "\$ADMIN_URL\/api\/cron\/agent-queue-drain"/);
  assert.match(queueProcessors, /-H "Authorization: Bearer \$CRON_SECRET"/);
  assert.match(queueProcessors, /id: agent_queue_drain\n\s+continue-on-error: true/);
  assert.match(queueProcessors, /steps\.agent_queue_drain\.outcome/);
});

test('agent-queue-drain is a selectable workflow_dispatch job routed to the queue processors', () => {
  assert.match(workflow, /- agent-queue-drain/);
  assert.match(queueProcessors, /github\.event\.inputs\.job == 'agent-queue-drain'/);
});
