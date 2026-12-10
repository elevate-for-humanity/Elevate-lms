// @vitest-environment node
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
const { guard, orchestrator } = vi.hoisted(() => ({ guard: vi.fn(), orchestrator: vi.fn() }));
vi.mock('@/lib/devstudio/api-auth', () => ({ apiRequireDevStudio: guard }));
vi.mock('@/lib/ai/task-orchestrator', () => ({ getTaskOrchestrator: orchestrator }));
import { GET as list } from '@/apps/marketing/app/api/ai/tasks/route';
import { GET as read, PATCH as edit } from '@/apps/marketing/app/api/ai/tasks/[taskId]/route';

it.each([401,403,503])('propagates Dev Studio admission failure %i before any task operation', async status => {
  guard.mockResolvedValue({ error: Response.json({}, { status }) });
  const params={params:Promise.resolve({taskId:'existing'})};
  const request = new NextRequest('http://localhost/api/ai/tasks/existing');
  expect((await list(request)).status).toBe(status);
  expect((await read(request,params)).status).toBe(status);
  expect((await edit(request,params)).status).toBe(status);
  expect(orchestrator).not.toHaveBeenCalled();
});
