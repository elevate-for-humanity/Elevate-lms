import { beforeEach, expect, it, vi } from 'vitest';
const model = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ai/ai-service', () => ({ aiChat: model }));
import { parseCrewReview, recoverParisCrewReviewTasks, reviewParisCrewTask } from '@/lib/ai/runtime/crew-review';
import { drainLaneQueue, type LizzyTaskRow, type LizzyTaskStore } from '@/lib/ai/lizzy/engine';

const repairId = '00000000-0000-4000-8000-000000000001';
const owner = '00000000-0000-4000-8000-000000000002';
const runId = 9000000000028;
const task: LizzyTaskRow = { id: 'review-ellie', agent_type: 'ELLIE', status: 'running',
  requested_by: owner, user_id: owner, correlation_id: `paris-repair:${repairId}:ELLIE:run:${runId}:initial`,
  command: 'Review the repair; do not modify anything. Report ACCEPTANCE CLEAR or BLOCKING.',
  execution_token: 'lease-one', attempts: 1, max_attempts: 3, updated_at: '2026-12-27T07:00:00Z' };

function fixture() {
  const rows: Record<string, any[]> = {
    profiles: [{ id: owner, role: 'admin' }],
    paris_code_repairs: [{ id: repairId, actor_id: owner, workflow_run_id: runId, status: 'patching',
      goal: 'Fix the broken lesson navigation', candidate: {}, verification: { crewTasks: { ELLIE: task.id } } }],
    paris_inprocess_runs: [{ run_id: runId, repair_id: repairId, status: 'in_progress' }],
    ai_tasks: [{ ...task }],
  };
  const writes: any[] = [];
  const db: any = { from(table: string) {
    const predicates: Array<(r: any) => boolean> = []; let patch: any;
    const result = () => {
      const found = (rows[table] ?? []).filter(r => predicates.every(p => p(r)));
      if (patch) for (const r of found) { writes.push({ table, id: r.id, patch }); Object.assign(r, patch); }
      return found;
    };
    const chain: any = {
      select: () => chain, eq: (k: string, v: unknown) => { predicates.push(r => r[k] === v); return chain; },
      in: (k: string, values: unknown[]) => { predicates.push(r => values.includes(r[k])); return chain; },
      like: (k: string, pattern: string) => { const re = new RegExp('^' + pattern.replace(/%/g, '.*') + '$'); predicates.push(r => re.test(r[k] ?? '')); return chain; },
      order: () => chain, limit: () => chain, update: (p: any) => { patch = p; return chain; },
      maybeSingle: async () => ({ data: result()[0] ?? null, error: null }),
      then: (resolve: any, reject: any) => Promise.resolve({ data: result(), error: null }).then(resolve, reject),
    }; return chain;
  } };
  return { db, rows, writes };
}

beforeEach(() => { model.mockReset(); model.mockResolvedValue({ provider: 'elevate', content: 'ACCEPTANCE CLEAR\nVerify navigation with independent tests before release.' }); });

it('reviews a bound ELLIE task with the owned model, without a workflow tool or HTTP session', async () => {
  const f = fixture();
  const result = await reviewParisCrewTask(f.db, task);
  expect(result).toMatchObject({ executed: true, tool: 'paris.crew.review', payload: {
    repairId, runId, lane: 'ELLIE', testsVerified: false, deploymentVerified: false, readyToMerge: false,
  } });
  expect(model).toHaveBeenCalledWith(expect.objectContaining({ providerPolicy: 'owned-only' }));
  expect(f.writes).toEqual([]);
});

it.each(['retired-run', 'wrong-owner', 'non-admin', 'unbound-task', 'lost-token'])('refuses %s before inference', async failure => {
  const f = fixture();
  if (failure === 'retired-run') f.rows.paris_code_repairs[0].workflow_run_id++;
  if (failure === 'wrong-owner') f.rows.paris_code_repairs[0].actor_id = 'someone-else';
  if (failure === 'non-admin') f.rows.profiles[0].role = 'student';
  if (failure === 'unbound-task') f.rows.paris_code_repairs[0].verification.crewTasks.ELLIE = 'other-task';
  if (failure === 'lost-token') f.rows.ai_tasks[0].execution_token = 'new-lease';
  await expect(reviewParisCrewTask(f.db, task)).rejects.toThrow(/PARIS_CREW_(BINDING_UNVERIFIED|LEASE_REQUIRED)/);
  expect(model).not.toHaveBeenCalled();
});

it('refuses a lease replaced while the model is working', async () => {
  const f = fixture();
  model.mockImplementationOnce(async () => { f.rows.ai_tasks[0].execution_token = 'replacement'; return { provider: 'elevate', content: 'ACCEPTANCE CLEAR' }; });
  await expect(reviewParisCrewTask(f.db, task)).rejects.toThrow('PARIS_CREW_LEASE_REQUIRED');
});

it('refuses a run replaced while the model is working', async () => {
  const f = fixture();
  model.mockImplementationOnce(async () => { f.rows.paris_code_repairs[0].workflow_run_id++; return { provider: 'elevate', content: 'ACCEPTANCE CLEAR' }; });
  await expect(reviewParisCrewTask(f.db, task)).rejects.toThrow('PARIS_CREW_BINDING_UNVERIFIED');
});

it('refuses a task reassigned while the model is working', async () => {
  const f = fixture();
  model.mockImplementationOnce(async () => { f.rows.ai_tasks[0].requested_by = 'another-owner'; return { provider: 'elevate', content: 'ACCEPTANCE CLEAR' }; });
  await expect(reviewParisCrewTask(f.db, task)).rejects.toThrow('PARIS_CREW_LEASE_REQUIRED');
});

it('does not accept an external provider as the owned reviewer', async () => {
  model.mockResolvedValueOnce({ provider: 'openai', content: 'ACCEPTANCE CLEAR' });
  await expect(reviewParisCrewTask(fixture().db, task)).rejects.toThrow('PARIS_CREW_REVIEW_VERDICT_REQUIRED');
});

it.each(['I completed the review.', 'RULES CLEAR', ''])('never treats an unsigned answer as a crew verdict', async content => {
  model.mockResolvedValue({ provider: 'elevate', content });
  await expect(reviewParisCrewTask(fixture().db, task)).rejects.toThrow('PARIS_CREW_REVIEW_VERDICT_REQUIRED');
});

it('re-asks once for the verdict line when the owned model answers unsigned, then accepts its signed restatement', async () => {
  model.mockResolvedValueOnce({ provider: 'elevate', content: 'The navigation fix looks complete to me.' });
  model.mockResolvedValueOnce({ provider: 'elevate', content: 'ACCEPTANCE CLEAR\nThe navigation fix looks complete to me.' });
  const result = await reviewParisCrewTask(fixture().db, task);
  expect(result).toMatchObject({ executed: true, payload: { verdict: 'ACCEPTANCE CLEAR' } });
  expect(model).toHaveBeenCalledTimes(2);
  const reask = model.mock.calls[1][0];
  expect(reask.messages.at(-2)).toMatchObject({ role: 'assistant', content: 'The navigation fix looks complete to me.' });
  expect(reask.messages.at(-1).content).toContain('ACCEPTANCE CLEAR');
});

it('does not re-ask an external provider answer', async () => {
  model.mockResolvedValue({ provider: 'openai', content: 'ACCEPTANCE CLEAR' });
  await expect(reviewParisCrewTask(fixture().db, task)).rejects.toThrow('PARIS_CREW_REVIEW_VERDICT_REQUIRED');
  expect(model).toHaveBeenCalledTimes(1);
});

it('recovers only the current bound routing failure, preserving attempts and approvals', async () => {
  const f = fixture(); Object.assign(f.rows.ai_tasks[0], { status: 'blocked', error_message: 'ELLIE_TOOL_NOT_PERMITTED: tool workflows.inspect is outside the registered capabilities.' });
  expect(await recoverParisCrewReviewTasks(f.db)).toEqual({ recovered: 1 });
  expect(f.rows.ai_tasks[0]).toMatchObject({ id: task.id, status: 'queued', attempts: 1, execution_token: null, correlation_id: task.correlation_id });
  expect(await recoverParisCrewReviewTasks(f.db)).toEqual({ recovered: 0 });
});

it.each(['retired', 'approval', 'attempts'])('does not recover %s tasks', async kind => {
  const f = fixture(); Object.assign(f.rows.ai_tasks[0], { status: 'blocked', error_message: 'Authenticated role is not authorized for this tool.' });
  if (kind === 'retired') f.rows.paris_code_repairs[0].workflow_run_id++;
  if (kind === 'approval') f.rows.ai_tasks[0].requires_approval = true;
  if (kind === 'attempts') f.rows.ai_tasks[0].attempts = 3;
  expect(await recoverParisCrewReviewTasks(f.db)).toEqual({ recovered: 0 });
  expect(f.writes).toEqual([]);
});

it('does not parse arbitrary or cross-lane queue labels as authority', () => {
  expect(parseCrewReview({ ...task, agent_type: 'ZORA' })).toBeNull();
  expect(parseCrewReview({ ...task, correlation_id: 'paris-repair:invalid' })).toBeNull();
});

it('the lane engine bypasses natural-language tool planning only for the dedicated crew reviewer', async () => {
  const rows = [{ ...task, status: 'pending', execution_token: null }];
  const execute = vi.fn();
  const store: LizzyTaskStore = {
    agentType: 'ELLIE', fetchTasks: async () => rows,
    updateTask: async (_id, patch, guard) => { if (rows[0].status !== guard.expectedStatus) return false; Object.assign(rows[0], patch); return true; },
    reviewCrewTask: async () => ({ ok: true, executed: true, status: 'completed', tool: 'paris.crew.review', message: 'ACCEPTANCE CLEAR', provider: 'elevate' }),
  };
  const result = await drainLaneQueue(store, { execute }, 1, 'ELLIE');
  expect(result.completed).toBe(1); expect(execute).not.toHaveBeenCalled();
  expect(rows[0].result_json).toMatchObject({ agent: 'ELLIE', message: 'ACCEPTANCE CLEAR' });
});

it('ordinary background tools receive the stored actor role, never an invented administrator role', async () => {
  const rows: LizzyTaskRow[] = [{ ...task, status: 'pending', agent_type: 'LIZZY', correlation_id: 'ordinary-task',
    tool_name: 'workflows.inspect', command: 'inspect workflows' }];
  const execute = vi.fn(async () => ({ ok: true, executed: true, status: 'completed' as const,
    tool: 'workflows.inspect', message: 'Read actual workflow state' }));
  const resolveActorRoles = vi.fn(async () => ['staff']);
  const store: LizzyTaskStore = { agentType: 'LIZZY', fetchTasks: async () => rows,
    updateTask: async (_id, patch, guard) => { if (rows[0].status !== guard.expectedStatus) return false; Object.assign(rows[0], patch); return true; } };
  await drainLaneQueue(store, { execute, resolveActorRoles }, 1, 'LIZZY');
  expect(resolveActorRoles).toHaveBeenCalledWith(expect.objectContaining({ requested_by: owner, user_id: owner }));
  expect(execute).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ actorId: owner, actorRoles: ['staff'] }));
});
