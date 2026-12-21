import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  IRS_WHERE_MY_REFUND_URL,
  SYSTEM_TRACKER_STATES,
  TRACKER_STATE_LABELS,
  canTransitionTracker,
  deriveTrackerState,
  isTrackerState,
  withTrackerState,
} from '@/lib/tax-software/workspace';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Return/refund tracker. The workspace records what it proves (calculated,
 * signed, packet downloaded) and what the taxpayer reports after the return
 * leaves the workspace (mailed, preparer filed, refund received). It never
 * claims IRS acceptance — refund status itself is checked at the IRS.
 */
export async function GET(req: NextRequest) {
  const ctx = await requireOwnedTaxReturn(req.nextUrl.searchParams.get('returnId'));
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  const state = deriveTrackerState(taxReturn.return_json);
  const { data: events } = await supabase
    .from('tax_return_events')
    .select('event_type,detail,created_at')
    .eq('tax_return_id', taxReturn.id)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(50);
  return taxJson({
    state,
    label: TRACKER_STATE_LABELS[state],
    history: taxReturn.return_json?.tracker?.history ?? [],
    events: events ?? [],
    irsWhereMyRefundUrl: IRS_WHERE_MY_REFUND_URL,
    disclosure:
      'States after filing are reported by you or your preparer. The IRS is the source of truth for refund status.',
  });
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  const ctx = await requireOwnedTaxReturn(body?.returnId);
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;

  const next = body?.state;
  if (!isTrackerState(next)) {
    return taxJson({ error: 'Choose a valid tracker status.' }, { status: 400 });
  }
  if (SYSTEM_TRACKER_STATES.includes(next)) {
    return taxJson(
      { error: 'That status is recorded by the workspace when the step is completed.' },
      { status: 422 },
    );
  }
  const current = deriveTrackerState(taxReturn.return_json);
  if (next !== current && !canTransitionTracker(current, next)) {
    return taxJson(
      {
        error: `Complete the current step first: ${TRACKER_STATE_LABELS[current]}`,
        state: current,
      },
      { status: 422 },
    );
  }
  const returnJson = withTrackerState(taxReturn.return_json, next, 'taxpayer');
  const { data: saved, error } = await supabase
    .from('tax_returns')
    .update({ return_json: returnJson, updated_at: new Date().toISOString() })
    .eq('id', taxReturn.id)
    .eq('created_by_user_id', user.id)
    .eq('service_type', 'self_file')
    .eq('updated_at', taxReturn.updated_at)
    .select('id')
    .maybeSingle();
  if (error) return taxJson({ error: 'Unable to update tracker' }, { status: 500 });
  if (!saved) {
    return taxJson({ error: 'The return changed. Reload before updating.' }, { status: 409 });
  }
  await recordTaxReturnEvent(supabase, {
    returnId: taxReturn.id,
    userId: user.id,
    eventType: 'tracker_state_reported',
    detail: { from: current, to: next },
  });
  return taxJson({ success: true, state: next, label: TRACKER_STATE_LABELS[next] });
}
