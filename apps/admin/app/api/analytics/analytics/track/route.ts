// POST /api/analytics/track
// Receives page views, web vitals, and custom events from SelfHostedAnalytics.
// Stores in the analytics_events table. Silently accepts unknown event shapes.

// PUBLIC ROUTE: anonymous page-view tracking — no auth required

import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'public');
  if (rateLimited) return rateLimited;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const supabase = await requireAdminClient();
  if (!supabase) {
    // Non-fatal — analytics must never break the app
    return NextResponse.json({ ok: true });
  }

  try {
    // analytics_events has exactly five columns (id, user_id, event_type,
    // event_data, created_at — baseline migration 20260601000005). This
    // route previously inserted eleven columns that do not exist on the
    // table, so every insert failed and the catch below swallowed it:
    // the table recorded nothing while callers were told { ok: true }.
    // Insert the real shape, and log failures instead of hiding them.
    const { event: _event, ...rest } = body;
    const { error } = await supabase.from('analytics_events').insert({
      event_type: typeof body.event === 'string' ? body.event : 'unknown',
      event_data: rest,
    });
    if (error) {
      console.error('[analytics/track] analytics_events insert failed', { error: error.message });
    }
  } catch (error) {
    // Non-fatal for the caller — analytics must never break the app — but
    // never silent: a dead analytics pipeline must be visible in logs.
    console.error('[analytics/track] analytics_events insert failed', {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return NextResponse.json({ ok: true });
}
