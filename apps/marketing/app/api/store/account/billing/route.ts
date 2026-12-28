import { NextRequest, NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { ALL_AUTHENTICATED_ROLES } from '@/lib/rbac/role-matrix';
import { requireAdminClient } from '@/lib/supabase/admin';
import { storeBillingKeys } from '@/lib/store/customer-billing';
import { applyRateLimit } from '@/lib/api/withRateLimit';
export const runtime = 'nodejs';

const STORE_SCHEDULE_TYPES = [
  'platform_subscription',
  'individual_app_subscription',
  'course_builder_subscription',
  'host_shop_subscription',
  'store_subscription_renewal',
];

/**
 * Self-serve pause / resume / cancel for owned Store invoice schedules.
 * Pause stops future renewal invoices; the current paid period is untouched.
 * Resume reactivates from today at the earliest (no back-billing for the
 * paused stretch). Cancel is terminal for future invoices. Default action
 * is cancel for backward compatibility with the original stop button.
 * Automatic PayPal agreements are not managed here; they follow the signed
 * recurring-release flow.
 */
export async function POST(request: NextRequest) {
  const limited = await applyRateLimit(request, 'api');
  if (limited) return limited;
  const auth = await apiRequireRoles(request, ALL_AUTHENTICATED_ROLES);
  if (auth.error) return auth.error;
  const body = await request.json().catch(() => null);
  if (
    typeof body?.scheduleId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.scheduleId)
  )
    return NextResponse.json({ error: 'A valid schedule is required.' }, { status: 400 });
  const action = body?.action === undefined ? 'cancel' : body.action;
  if (!['pause', 'resume', 'cancel'].includes(action))
    return NextResponse.json({ error: 'Choose pause, resume, or cancel.' }, { status: 400 });
  try {
    const db = await requireAdminClient();
    const keys = await storeBillingKeys(db, auth.id);
    const now = new Date();
    let update: Record<string, unknown>;
    let fromStatuses: string[];
    if (action === 'pause') {
      update = { status: 'paused', updated_at: now.toISOString() };
      fromStatuses = ['active', 'paused'];
    } else if (action === 'cancel') {
      update = { status: 'canceled', updated_at: now.toISOString() };
      fromStatuses = ['active', 'paused', 'canceled'];
    } else {
      const current = await db
        .from('billing_schedules')
        .select('id,status,next_invoice_date')
        .eq('id', body.scheduleId)
        .eq('provider', 'quickbooks')
        .eq('collection_mode', 'manual_invoice')
        .in('customer_external_key', keys)
        .in('fulfillment_type', STORE_SCHEDULE_TYPES)
        .in('status', ['paused'])
        .maybeSingle();
      if (current.error) throw current.error;
      if (!current.data)
        return NextResponse.json({ error: 'Paused invoice schedule not found.' }, { status: 404 });
      const today = now.toISOString().slice(0, 10);
      update = {
        status: 'active',
        next_invoice_date: current.data.next_invoice_date > today ? current.data.next_invoice_date : today,
        dunning_status: 'none',
        grace_ends_at: null,
        suspended_at: null,
        updated_at: now.toISOString(),
      };
      fromStatuses = ['paused'];
    }
    const saved = await db
      .from('billing_schedules')
      .update(update)
      .eq('id', body.scheduleId)
      .eq('provider', 'quickbooks')
      .eq('collection_mode', 'manual_invoice')
      .in('customer_external_key', keys)
      .in('fulfillment_type', STORE_SCHEDULE_TYPES)
      .in('status', fromStatuses)
      .select('id')
      .maybeSingle();
    if (saved.error) throw saved.error;
    if (!saved.data)
      return NextResponse.json({ error: 'Invoice schedule not found.' }, { status: 404 });
    return NextResponse.json({ ok: true, action, status: update.status });
  } catch {
    return NextResponse.json(
      { error: 'The invoice schedule could not be updated. Please retry.' },
      { status: 503 },
    );
  }
}
