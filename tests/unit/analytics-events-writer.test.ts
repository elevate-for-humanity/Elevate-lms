// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ inserted: [] as Record<string, unknown>[] }));

vi.mock('@/lib/api/withRateLimit', () => ({ applyRateLimit: vi.fn(async () => null) }));
vi.mock('@/lib/supabase/admin', () => ({
  requireAdminClient: async () => ({
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        h.inserted.push(row);
        return { error: null };
      },
    }),
  }),
}));

import { POST } from '@/apps/admin/app/api/analytics/analytics/track/route';

// The analytics_events table (baseline migration 20260601000005) has exactly
// these columns. The track route used to insert eleven phantom columns, so
// every insert failed silently and the table stayed empty for 90 days.
const SCHEMA_COLUMNS = new Set(['id', 'user_id', 'event_type', 'event_data', 'created_at']);

describe('analytics track writer', () => {
  it('inserts only real analytics_events columns, with the event name as event_type', async () => {
    h.inserted.length = 0;
    const response = await POST(new NextRequest('https://example.test/api/analytics/analytics/track', {
      method: 'POST',
      body: JSON.stringify({
        event: 'pageview',
        path: '/store',
        referrer: '',
        user_agent: 'test-agent',
        screen_width: 1280,
        screen_height: 720,
        timestamp: '2026-12-13T00:00:00.000Z',
      }),
    }));
    expect(response.status).toBe(200);
    expect(h.inserted).toHaveLength(1);
    const row = h.inserted[0];
    for (const key of Object.keys(row)) expect(SCHEMA_COLUMNS.has(key)).toBe(true);
    expect(row.event_type).toBe('pageview');
    expect((row.event_data as Record<string, unknown>).path).toBe('/store');
  });
});
