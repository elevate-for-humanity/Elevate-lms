// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { POST } from '@/apps/admin/app/api/admin/review-queue/host-shop/route';

const mocks = vi.hoisted(() => ({ guard: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: async () => null }));
vi.mock('@/lib/admin/guards', () => ({ apiRequireAdmin: mocks.guard }));
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: async () => ({ rpc: mocks.rpc }) }));

const queue = 'b1a328ce-2078-43e4-9e7e-17bb6293a483';
function review(fields: Record<string, unknown> = {}) {
  return POST(new NextRequest('https://admin.example/api/admin/review-queue/host-shop', {
    method: 'POST',
    body: JSON.stringify({ queue_item_id: queue, user_id: 'spoof', action: 'approve', evidence_checked: true, ...fields }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guard.mockResolvedValue({ id: 'reviewer' });
  mocks.rpc.mockResolvedValue({ data: 'application-id', error: null });
});

it('requires authorized staff before accessing a queue item', async () => {
  mocks.guard.mockResolvedValue({ error: new NextResponse(null, { status: 403 }) });
  expect((await review()).status).toBe(403);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('requires a review confirmation, or a rejection reason', async () => {
  expect((await review({ evidence_checked: false })).status).toBe(400);
  expect((await review({ action: 'reject', reject_reason: ' ' })).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it('binds the decision to the authenticated reviewer, ignoring supplied user ids', async () => {
  expect((await review()).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith('resolve_host_shop_review', {
    p_actor: 'reviewer', p_queue: queue, p_action: 'approve', p_checked: true, p_reason: null,
  });
});

it('reports a changed or incomplete review without marking the item resolved', async () => {
  mocks.rpc.mockResolvedValue({ data: null, error: { code: 'P0001' } });
  expect((await review()).status).toBe(409);
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});
