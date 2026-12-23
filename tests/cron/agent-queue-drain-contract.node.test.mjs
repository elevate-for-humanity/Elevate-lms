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
const queueProcessors = workflow.split('queue-processors:\n')[1]?.split('  # ── Daily 8 AM')[0];
assert.ok(queueProcessors, 'Queue processors job must exist');
const selected = workflow.split('  selected-agent-drain:\n')[1]?.split('  queue-processors:\n')[0];
assert.ok(selected, 'Selected agent drain job must exist');

test('agent queue drain route is a GET route that fails closed without the cron secret', () => {
  assert.match(route, /export const GET = withRuntime\(_GET\)/);
  assert.match(route, /if \(!cronSecret \|\| authHeader !== `Bearer \$\{cronSecret\}`\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /runAgentQueueDrain\(db\)/);
});

test('the runner drains Lizzy, the unified surface, and stale Studio recovery in isolated stages', () => {
  assert.match(runner, /drainLizzyQueue\(createSupabaseLizzyStore\(db\), \{\}, 25\)/);
  assert.match(runner, /drainUnifiedTasks\(db, deps, 5\)/);
  assert.match(runner, /recoverStaleAiTasks\(db\)/);
});

test('the runner also dispositions the Studio backlog and drains studio steps in isolated stages', () => {
  // Dec 23, 2026: the census proved studio_run_steps had no
  // background driver and no disposition path — 215 non-terminal
  // steps, 209 with no ai_tasks row any drain could see. The runner
  // now closes the dead clusters with recorded reasons first, then
  // resumes checkpointed runs one step per pass.
  assert.match(runner, /runStudioBacklogDisposition\(db\)/);
  assert.match(runner, /cancelRetiredProviderApprovals\(db\)/);
  assert.match(runner, /drainStudioSteps\(db\)/);
  assert.match(runner, /stage: 'studio_disposition'/);
  assert.match(runner, /stage: 'studio_steps'/);
});

test('the runner also drains the ELLIE and ZORA lane queues and records the LIZZY feed heartbeat', () => {
  // Dec 23, 2026 wiring: the insert wake-up fires this runner, so a
  // producer-fed ZORA row (or an ELLIE lane row) must have a consumer
  // here, not only in the ai-lanes-drain route.
  assert.match(runner, /drainLaneQueue\(createSupabaseLaneStore\(db, 'ELLIE'\), \{\}, 10, 'ELLIE'\)/);
  assert.match(runner, /drainLaneQueue\(createSupabaseLaneStore\(db, 'ZORA'\), \{\}, 10, 'ZORA'\)/);
  assert.match(runner, /recordLizzyFeedHealth\(db\)/);
});

test('the daily autopilot tick runs the same shared drain runner as a backstop (one implementation)', () => {
  assert.match(tick, /runAgentQueueDrain\(db\)/);
  assert.doesNotMatch(tick, /drainUnifiedTasks\(db, \{\}, 5\)/);
});

test('queue processors sweep BOTH drain routes every 5 minutes — the clock restored Dec 23, 2026', () => {
  // Elizabeth's order, Dec 23, 2026: the 5-minute sweep removed on
  // Dec 14 (355e22c7/2216ce07/8899db5f) is restored IN ADDITION TO
  // the insert trigger, and the ai-lanes-drain route — never
  // registered in this scheduler at all before — is registered now.
  assert.match(queueProcessors, /api\/cron\/agent-queue-drain/);
  assert.match(queueProcessors, /api\/cron\/ai-lanes-drain/);
  assert.match(workflow, /cron: '\*\/5 \* \* \* \*'/);
  assert.match(queueProcessors, /github\.event\.schedule == '\*\/5 \* \* \* \*'/);
  // The manual agent-queue-drain dispatch stays with the
  // selected-agent-drain job (strict receipt), not this job.
  assert.doesNotMatch(queueProcessors, /inputs\.job == 'agent-queue-drain'/);
  assert.match(queueProcessors, /inputs\.job == 'ai-lanes-drain'/);
  assert.match(workflow, /- ai-lanes-drain/);
});

test('the Dec 23 wiring migration widens the wake-up and gives compliance_events its attribution + access', () => {
  const wiring = readFileSync(
    'supabase/migrations/20261223070000_ai_team_wiring.sql',
    'utf8',
  );
  // Wake-up: every lane + UNIFIED, and 'pending' rows included.
  assert.match(wiring, /new\.agent_type in \('UNIFIED', 'ELLIE', 'LIZZY', 'ZORA'\)/);
  assert.match(wiring, /new\.status in \('queued', 'planning', 'pending'\)/);
  // Ledger attribution columns + RLS + grants.
  assert.match(wiring, /ADD COLUMN IF NOT EXISTS agent_type/);
  assert.match(wiring, /ADD COLUMN IF NOT EXISTS compliance_item_id/);
  assert.match(wiring, /ADD COLUMN IF NOT EXISTS task_id/);
  assert.match(wiring, /ALTER TABLE public\.compliance_events ENABLE ROW LEVEL SECURITY/);
  assert.match(wiring, /GRANT ALL ON public\.compliance_events TO service_role/);
  // Agent registry bindings for scheduled operation.
  assert.match(wiring, /'engine_id', 'lizzy-engine-v1'/);
  assert.match(wiring, /'engine_id', 'zora-engine-v1'/);
});

test('selected agent dispatch runs only the agents and verifies the receipt', () => {
  assert.match(workflow, /- agent-queue-drain/);
  assert.doesNotMatch(queueProcessors, /github\.event\.inputs\.job == 'agent-queue-drain'/);
  assert.match(selected, /github\.event\.inputs\.job == 'agent-queue-drain'/);
  assert.deepEqual(selected.match(/\/api\/cron\/[a-z-]+/g), ['/api/cron/agent-queue-drain']);
  // Manual means manual: the by-hand job carries no schedule trigger.
  assert.doesNotMatch(selected, /event_name == 'schedule'/);
  assert.match(selected, /test "\$status" = 200/);
  assert.match(selected, /\.success == true/);
  assert.match(selected, /\.unified\.claimed == \.unified\.completed/);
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
