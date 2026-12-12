import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

describe('Admin AI operational planner safety', () => {
  let planAIToolFromCommand: typeof import('@/lib/ai/tools/planner').planAIToolFromCommand;
  let decomposePlan: typeof import('@/lib/platform/planner').decomposePlan;
  let requestsOperationalWrite: typeof import('@/lib/ai/command-intent').requestsOperationalWrite;

  beforeAll(async () => {
    ({ planAIToolFromCommand } = await import('@/lib/ai/tools/planner'));
    ({ decomposePlan } = await import('@/lib/platform/planner'));
    ({ requestsOperationalWrite } = await import('@/lib/ai/command-intent'));
  });

  it('does not certify a student lesson-progress request as QuickBooks advice', () => {
    const goal = 'Owner-directed admin override — record lesson completions for one student in the Bookkeeping & QuickBooks course. Mark exactly these 16 lessons complete; do not change hours.';
    expect(requestsOperationalWrite(goal)).toBe(true);
    expect(planAIToolFromCommand(goal)).toBeNull();
    const [step] = decomposePlan(goal).steps;
    expect(step.title).toBe('Record requested lesson progress');
    expect(step.expected_output).toBe('Registered student-record write receipt or explicit block');
    expect(requestsOperationalWrite(step.command)).toBe(true);
    expect(requestsOperationalWrite('Status check: have the 16 lessons been marked complete?')).toBe(false);
  });

  it('reads the repository revision without submitting a repair', () => {
    const goal = 'Read-only repository check. Report the current main commit and the file used to deploy Admin. Do not edit files, create repairs, or start workflows.';
    const steps = decomposePlan(goal).steps;
    expect(steps).toHaveLength(1);
    expect(planAIToolFromCommand(steps[0].command)).toEqual({ name: 'studio.repository.status', input: {} });
    expect(planAIToolFromCommand('Read-only. Review the repository code; do not fix any files.')).toBeNull();
    expect(planAIToolFromCommand('Read-only', { toolName: 'studio.engineering.execute' })).toBeNull();
  });

  it.each([
    'Audit the Course Builder',
    'Audit the Course Builder. Use read-only checks to inspect its current health, saved build status, worker dispatch and heartbeat, lesson preview, and browser workspace. Do not start jobs, modify data, repair anything, or deploy.',
  ])('audits the requested course capability: %s', (goal) => {
    const plan = decomposePlan(goal);
    expect(plan.steps.map((step) => planAIToolFromCommand(step.command)?.name)).toEqual([
      'courses.status', 'courses.health', 'devstudio.health',
    ]);
    expect(plan.steps.every((step) => !step.depends_on?.length)).toBe(true);
  });

  it('routes workflow inspection to the read-only inspector', () => {
    const planned = planAIToolFromCommand(
      'Inspect the active Cosmetology production course workflow and report its current step, checkpoint progress, provider, GPU allocation, failures, and estimated completion time. Read only: do not deploy, restart, cancel, modify data, or create additional GPU resources.',
    );

    expect(planned).toEqual({ name: 'workflows.inspect', input: {} });
  });

  it('does not treat a negated deployment instruction as authorization to deploy', () => {
    const planned = planAIToolFromCommand('Check the course status but do not deploy anything.');

    expect(planned?.name).not.toBe('deployments.autopilot');
  });

  it('still routes an affirmative deployment request to the governed deployment tool', () => {
    const planned = planAIToolFromCommand('Deploy the latest approved Admin build.');

    expect(planned).toEqual({ name: 'deployments.autopilot', input: { workflow: 'deploy-admin', confirmation: 'CONFIRM DEPLOY' } });
  });

  it('keeps an explicit read-only Studio diagnostic on read-only tools', () => {
    const plan = decomposePlan(
      'READ-ONLY DIAGNOSTIC TEST. Verify the Studio provider, router, and tool-response path. Report the current Studio health and name one read-only internal tool you can successfully execute. Do not modify data, create records, start or stop jobs, approve tasks, deploy, publish, send messages, upload, or delete anything.',
    );

    expect(plan.steps).toHaveLength(3);
    expect(plan.steps.map((step) => planAIToolFromCommand(step.command)?.name)).toEqual([
      'devstudio.health',
      'system.health',
      'workflows.inspect',
    ]);
    expect(plan.steps.some((step) => step.title === 'Create snapshot')).toBe(false);
  });

  it('never treats an explicit read-only request as affirmative deployment authorization', () => {
    const plan = decomposePlan(
      'READ-ONLY: inspect the current course status and report it. Do not deploy anything.',
    );

    expect(plan.steps.some((step) => step.title === 'Create snapshot')).toBe(false);
    expect(plan.steps.some((step) => step.title === 'Execute approved deployment')).toBe(false);
  });

  it.each([
    'Fix Paris and Course Builder source code and add regression tests. Begin with a read-only baseline of provider health. Preserve completed lessons.',
    'Fix Course Builder source code and workflow, inspect jobs and provider health, and add regression tests. Begin with a read-only baseline.',
  ])('preserves a repair goal that begins with a read-only diagnostic phase: %s', (goal) => {
    const plan = decomposePlan(goal);
    expect(plan.steps[0]).toMatchObject({ title: 'Implement repository outcome', command: goal });
    expect(planAIToolFromCommand(goal)?.name).toBe('studio.engineering.execute');
  });

  it('keeps incidental provider health words from replacing repository repair', () => {
    const goal = 'Fix Course Builder source code, verify provider health, and add regression tests.';
    expect(planAIToolFromCommand(goal)?.name).toBe('studio.engineering.execute');
  });

  it('preserves a global read-only constraint even with a diagnostic first phase', () => {
    const goal = 'Read-only diagnostic: inspect provider health and source code. Begin with read-only checks. Do not modify or deploy.';
    expect(decomposePlan(goal).steps[0]?.title).toBe('Studio provider health');
    expect(planAIToolFromCommand(goal)?.name).toBe('devstudio.health');
  });
});
