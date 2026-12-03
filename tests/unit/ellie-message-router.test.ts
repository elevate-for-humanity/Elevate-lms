import { describe, expect, it } from 'vitest';
import {
  routeEllieMessage,
  selectStudioAgent,
  shouldOrchestrateMessage,
} from '@/lib/devstudio/ellie-message-router';
import { planAIToolFromCommand } from '@/lib/ai/tools/planner';
import { decomposePlan } from '@/lib/platform/planner';

describe('routeEllieMessage', () => {
  it('routes explicit deploy commands to command execution', () => {
    expect(routeEllieMessage('Deploy the LMS service')).toBe('command');
  });

  it('routes live admin queries to ops', () => {
    expect(routeEllieMessage('How many pending applications are there?')).toBe('ops');
  });

  it('routes code search to platform tools', () => {
    expect(routeEllieMessage('Search code for proxy.ts middleware errors')).toBe('platform');
  });

  it('routes course creation to the tool orchestrator instead of raw command execution', () => {
    expect(routeEllieMessage('Build a course for medical assistants')).toBe('platform');
    expect(routeEllieMessage('Generate a course about workplace safety')).toBe('platform');
    expect(routeEllieMessage('Use the course builder to make a CNA course')).toBe('platform');
  });

  it('routes read-only course lookup to unified platform tools', () => {
    expect(routeEllieMessage('Show me the cosmetology course')).toBe('platform');
    expect(routeEllieMessage('Open the Indiana Cosmetology License course')).toBe('platform');
    expect(selectStudioAgent('Show me the cosmetology course')).toBe('PARIS');
  });

  it('routes website creation and publishing to the tool orchestrator', () => {
    expect(routeEllieMessage('Build a website for a training provider')).toBe('platform');
    expect(routeEllieMessage('Publish the website after checking it')).toBe('platform');
  });

  it('keeps conversational repair follow-ups in the stateful tool orchestrator', () => {
    expect(routeEllieMessage('Can u fix this')).toBe('platform');
    expect(routeEllieMessage('Please continue and correct it')).toBe('platform');
  });
});

describe('shouldOrchestrateMessage', () => {
  it('sends requested outcomes and operational verification through the durable planner', () => {
    expect(shouldOrchestrateMessage('Fix QuickBooks and verify the connection')).toBe(true);
    expect(shouldOrchestrateMessage('Audit the live admin dashboard')).toBe(true);
    expect(shouldOrchestrateMessage('Deploy the approved build')).toBe(true);
  });

  it('keeps informational questions conversational', () => {
    expect(shouldOrchestrateMessage('What is QuickBooks used for?')).toBe(false);
    expect(shouldOrchestrateMessage('Explain the apprenticeship workflow')).toBe(false);
  });
});

describe('durable orchestration planning', () => {
  it('grounds QuickBooks in its canonical live integration', () => {
    expect(planAIToolFromCommand('Check QuickBooks connection status')).toEqual({
      name: 'quickbooks.status',
      input: {},
    });
    expect(planAIToolFromCommand('Sync QuickBooks payroll')).toEqual({
      name: 'quickbooks.syncPayroll',
      input: { action: 'sync_payroll' },
    });
  });

  it('routes provider credential health to read-only Studio health', () => {
    expect(
      planAIToolFromCommand(
        'Inspect current provider health. Report whether the existing OpenHands engineering credential is configured. Read only.',
      ),
    ).toEqual({ name: 'devstudio.health', input: {} });
  });

  it('preserves the requested operational outcome in the durable plan', () => {
    const audit = decomposePlan('Audit the live admin dashboard');
    expect(audit.steps[0]?.command).toBe('Audit the live admin dashboard');

    const deploy = decomposePlan('Deploy the approved Admin build');
    expect(deploy.steps.at(-1)?.command).toBe('Deploy the approved Admin build');
  });

  it('does not bury compound engineering repair behind a generic pre-deploy audit', () => {
    const goal =
      'Fix the repository workflow, add regression tests, commit the changed files, deploy, and verify production';
    const plan = decomposePlan(goal);
    expect(plan.steps.map((step) => step.title)).toEqual([
      'Implement repository outcome',
      'Run authoritative CI validation',
      'Deploy the verified build',
      'Verify production',
    ]);
    expect(plan.steps[0]).toMatchObject({
      title: 'Implement repository outcome',
      command: goal,
    });
    expect(plan.steps[1]?.depends_on).toEqual(['s1']);
    expect(plan.steps[2]?.depends_on).toEqual(['s2']);
    expect(plan.steps[3]?.depends_on).toEqual(['s3']);
  });

  it('does not turn a read-only request with a deployment prohibition into a deployment plan', () => {
    const goal =
      'Inspect provider health. Read only. Do not deploy, create snapshots, or modify production.';
    const plan = decomposePlan(goal);

    expect(plan.steps.map(step => planAIToolFromCommand(step.command)?.name)).toEqual([
      'devstudio.health', 'system.health', 'workflows.inspect',
    ]);
    expect(plan.steps.some((step) => step.title === 'Create snapshot')).toBe(false);
  });

  it.each(['QuickBooks billing', 'enrollment forms', 'QuickBooks billing and enrollment forms'])(
    'preserves repository repair scope when the goal mentions %s', (feature) => {
      const goal = `Repair the repository code for Admin, Course Builder, Store, and ${feature}; add regression tests, deploy the verified build, and verify production.`;
      const plan = decomposePlan(goal);
      expect(plan.steps[0]).toMatchObject({
        title: 'Implement repository outcome', command: goal, runner: 'studio-engineering',
      });
      expect(plan.steps.at(-1)?.title).toBe('Verify production');
      expect(plan.steps.some(step => step.title === 'Prepare authorized reconnection')).toBe(false);
    },
  );

  it('keeps a focused QuickBooks reconnection request on its existing operational flow', () => {
    expect(decomposePlan('Reconnect QuickBooks').steps.map(step => step.title)).toEqual([
      'Verify QuickBooks connection', 'Prepare authorized reconnection',
    ]);
  });
});

describe('selectStudioAgent', () => {
  it.each([
    ['Build an adaptive CNA course', 'PARIS'],
    ['Audit RLS policies and verified claims', 'PARIS'],
    ['Interview a business owner and build their website', 'PARIS'],
    ['Inspect the failed deployment workflow', 'PARIS'],
  ])('routes %s to %s', (message, agent) => {
    expect(selectStudioAgent(message)).toBe(agent);
  });
});


describe('explicit execution constraints', () => {
  const prompt = 'Audit test: reply with PARIS_AUDIT_READY. Do not call tools, change data, run workflows, deploy, purchase credits, or send messages.';
  it('keeps an explicit no-tools reply out of durable orchestration', () => {
    expect(shouldOrchestrateMessage(prompt)).toBe(false);
    expect(() => decomposePlan(prompt)).toThrow('Tool execution is disabled');
  });
  it('does not turn prohibited action lists into requested actions', () => {
    expect(shouldOrchestrateMessage('Say hello. Do not change data, run workflows, deploy, or send messages.')).toBe(false);
    const plan = decomposePlan('Fix the repository code, add regression tests. Do not send messages, publish, or deploy.');
    expect(plan.steps.some(step => step.title === 'Deploy the verified build')).toBe(false);
  });
  it('retains an affirmative repair after a prohibition', () => {
    expect(shouldOrchestrateMessage('Do not deploy, but fix the routing code.')).toBe(true);
  });
});

describe('requested outcome is not replaced with QuickBooks readiness', () => {
  it.each([
    'Create a QuickBooks invoice for the approved customer and return the invoice number.',
    'Execute these two POST calls and return invoice numbers.\nPOST https://admin.elevateforhumanity.org/api/admin/billing/invoices, Content-Type: application/json',
    'Send the invoice and do not check the QuickBooks connection first.',
  ])('preserves an unsupported invoice action for blocking: %s', (command) => {
    const [step] = decomposePlan(command).steps;
    expect(step.title).toBe('Execute requested invoice operation');
    expect(step.command).toBe(command);
    expect(planAIToolFromCommand(command)).toBeNull();
    expect(planAIToolFromCommand(command, { toolName: 'quickbooks.status' })).toBeNull();
  });

  it('leaves supported sync work on the governed execution path', () => {
    const command = 'Sync QuickBooks expenses';
    expect(decomposePlan(command).steps[0]?.command).toBe(command);
    expect(planAIToolFromCommand(command)).toEqual({
      name: 'quickbooks.syncExpenses',
      input: { action: 'sync_expenses' },
    });
  });

  it('does not substitute connection evidence for a request to retrieve invoices', () => {
    const command = 'Get the last five QuickBooks invoices';
    expect(decomposePlan(command).steps.some(step => step.command === 'Check QuickBooks connection status')).toBe(false);
    expect(planAIToolFromCommand(command)?.name).not.toBe('quickbooks.status');
  });
});
