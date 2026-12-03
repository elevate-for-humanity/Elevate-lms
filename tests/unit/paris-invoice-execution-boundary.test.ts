import { beforeEach, describe, expect, it, vi } from 'vitest';
import { executeAICommand } from '@/lib/ai/runtime/command-executor';

const { registered, advisory, observe } = vi.hoisted(() => ({
  registered: vi.fn(),
  advisory: vi.fn(),
  observe: vi.fn(),
}));
vi.mock('@/lib/ai/tools/executor', () => ({ executeRegisteredAITool: registered }));
vi.mock('@/lib/ai/execute-ai-task', () => ({ executeAiTask: advisory }));
vi.mock('@/lib/ai/runtime/supervision', () => ({ recordParisObservation: observe }));

beforeEach(() => {
  vi.resetAllMocks();
});

describe('PARIS requested execution boundary', () => {
  it('reports blocked even for an old task with the wrong saved status tool', async () => {
    const result = await executeAICommand(
      'Execute the POST calls exactly once.\nPOST https://admin.elevateforhumanity.org/api/admin/billing/invoices',
      {
        agent: 'PARIS', actorId: 'fixture-admin', actorRoles: ['admin'],
        adminOrigin: 'https://admin.example.test', commandContext: { toolName: 'quickbooks.status' },
      },
    );
    expect(result).toMatchObject({ ok: false, executed: false, status: 'blocked' });
    expect(result.message).toContain('no registered invoice action');
    expect(registered).not.toHaveBeenCalled();
    expect(advisory).not.toHaveBeenCalled();
    expect(observe).toHaveBeenCalledWith(expect.objectContaining({ status: 'blocked' }));
  });

  it('does not execute a read tool or generate advisory output for a requested write', async () => {
    const result = await executeAICommand('Update the live record now', {
      agent: 'PARIS', actorId: 'fixture-admin', actorRoles: ['admin'],
      adminOrigin: 'https://admin.example.test', commandContext: { toolName: 'quickbooks.status' },
    });
    expect(result).toMatchObject({ ok: false, executed: false, status: 'blocked' });
    expect(registered).not.toHaveBeenCalled();
    expect(advisory).not.toHaveBeenCalled();
  });
  it('does not count a successful fetch of QuickBooks records as a completed sync', async () => {
    registered.mockResolvedValue({
      tool: 'quickbooks.syncExpenses', status: 'completed', ok: true,
      classification: 'write', payload: { ok: true, synced: 4 },
    });
    const result = await executeAICommand('Sync QuickBooks expenses', {
      agent: 'PARIS', actorId: 'fixture-admin', actorRoles: ['admin'],
      adminOrigin: 'https://admin.example.test', approvalGranted: true,
    });
    expect(result).toMatchObject({ ok: false, executed: true, status: 'blocked' });
    expect(result.message).toContain('not a persisted synchronization receipt');
    expect(registered).toHaveBeenCalledOnce();
  });
});
