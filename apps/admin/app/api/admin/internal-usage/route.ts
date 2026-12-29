export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { apiRequireAdmin } from '@/lib/admin/guards';
import {
  INTERNAL_USAGE_DEFAULTS,
  getInternalUsageSummary,
} from '@/lib/ai/internal-usage';

/**
 * The owner's per-person internal-usage view (owner rules, Dec 29,
 * 2026): who used the model through internal surfaces, attached to
 * what work, how much, and when — read from the internal-usage
 * ledger (internal_usage_events) with each person's caps beside
 * their use. Quota hits and refused unattached attempts are part
 * of the same read.
 *
 * GET  ?days=7            → per-person summaries + the defaults.
 * PATCH { actorId, dailyCallCap?, dailyCostCapMicros? }
 *                         → set that person's caps (the admin-side
 *                           setting; NULL clears a field back to
 *                           the platform default). No code change.
 */
export async function GET(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const daysParam = Number(request.nextUrl.searchParams.get('days') ?? '7');
  const days = Number.isFinite(daysParam) ? Math.min(90, Math.max(1, Math.floor(daysParam))) : 7;

  const db = await requireAdminClient();
  const people = await getInternalUsageSummary(db, { days });
  return NextResponse.json({ people, defaults: INTERNAL_USAGE_DEFAULTS, days });
}

export async function PATCH(request: NextRequest) {
  const auth = await apiRequireAdmin(request);
  if (auth.error) return auth.error;

  const body = (await request.json().catch(() => ({}))) as {
    actorId?: unknown;
    dailyCallCap?: unknown;
    dailyCostCapMicros?: unknown;
  };
  const actorId = typeof body.actorId === 'string' ? body.actorId : '';
  if (!actorId) {
    return NextResponse.json({ error: 'actorId is required' }, { status: 400 });
  }
  const capOrNull = (value: unknown): number | null | undefined => {
    if (value === null) return null;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value);
    return undefined;
  };
  const dailyCallCap = capOrNull(body.dailyCallCap);
  const dailyCostCapMicros = capOrNull(body.dailyCostCapMicros);
  if (dailyCallCap === undefined && dailyCostCapMicros === undefined) {
    return NextResponse.json(
      { error: 'Provide dailyCallCap and/or dailyCostCapMicros (a positive number, or null to reset to the platform default).' },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();
  const patch: Record<string, unknown> = {
    actor_id: actorId,
    updated_by: auth.id,
    updated_at: new Date().toISOString(),
  };
  if (dailyCallCap !== undefined) patch.daily_call_cap = dailyCallCap;
  if (dailyCostCapMicros !== undefined) patch.daily_cost_cap_micros = dailyCostCapMicros;

  const { error } = await db.from('internal_usage_limits').upsert(patch, { onConflict: 'actor_id' });
  if (error) {
    // The raw database error stays in the server log; the client gets
    // the plain sentence, as every admin route answers (the auth-gaps
    // audit's LEAKS rule: no internal error details in responses).
    console.error('[admin/internal-usage] allowance save failed', error);
    return NextResponse.json({ error: 'The allowance could not be saved. Please retry.' }, { status: 502 });
  }
  return NextResponse.json({ ok: true, actorId, dailyCallCap: dailyCallCap ?? undefined, dailyCostCapMicros: dailyCostCapMicros ?? undefined });
}
