import { NextResponse } from 'next/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { withRuntime } from '@/lib/api/withRuntime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Provider-confirmed PayPal/QuickBooks webhooks own payment state. This cron
// reports ledger exceptions without inferring a failed payment from a due date
// or sending repeat reminders on every run.
async function _GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  const inTwoDays = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [schedules, invoices] = await Promise.all([
    db.from('billing_schedules')
      .select('id,status,collection_mode,provider_status,next_invoice_date')
      .eq('provider', 'quickbooks').in('status', ['active', 'paused']).limit(1000),
    db.from('billing_invoices')
      .select('id,status,due_at')
      .eq('provider', 'quickbooks').in('status', ['open', 'past_due']).limit(1000),
  ]);
  if (schedules.error || invoices.error) {
    return NextResponse.json({ error: 'Billing ledger unavailable.' }, { status: 503 });
  }

  const scheduleRows = schedules.data || [];
  const invoiceRows = invoices.data || [];

  // Reconciliation (fix program J-02, Dec 30 2026): an active self-pay
  // enrollment carrying a tuition balance with no ACTIVE billing schedule
  // is a stranded student — billing silently never happens for them. The
  // activation path now asserts a schedule at activation; this daily check
  // names whatever still slips through (or predates the assertion) in an
  // admin alert, once per day, with each enrollment's schedule state so
  // staff can tell an owner-ordered pause from a true gap.
  let missingScheduleEnrollments = 0;
  try {
    const [enrollments, programs, tuitionSchedules] = await Promise.all([
      db.from('program_enrollments')
        .select('id,amount_paid_cents,program_id')
        .eq('status', 'active').is('revoked_at', null).eq('funding_source', 'self_pay').limit(500),
      db.from('programs').select('id,price').limit(500),
      db.from('billing_schedules')
        .select('status,enrollment_id,fulfillment_payload')
        .eq('fulfillment_type', 'tuition_payment').limit(1000),
    ]);
    if (!enrollments.error && !programs.error && !tuitionSchedules.error) {
      const priceByProgram = new Map(
        (programs.data || []).map((p: any) => [p.id, Math.round(Number(p.price || 0) * 100)]),
      );
      const statesByEnrollment = new Map<string, string[]>();
      for (const s of tuitionSchedules.data || []) {
        const eid = (s as any).enrollment_id || (s as any).fulfillment_payload?.enrollment_id;
        if (eid) statesByEnrollment.set(eid, [...(statesByEnrollment.get(eid) || []), (s as any).status]);
      }
      const stranded = (enrollments.data || [])
        .filter((e: any) => {
          const tuition = priceByProgram.get(e.program_id) || 0;
          if (!tuition || Number(e.amount_paid_cents || 0) >= tuition) return false;
          return !(statesByEnrollment.get(e.id) || []).includes('active');
        })
        .map((e: any) => ({
          enrollment_id: e.id,
          schedule_states: statesByEnrollment.get(e.id) || [],
        }));
      missingScheduleEnrollments = stranded.length;
      if (stranded.length) {
        const dayStart = `${today}T00:00:00.000Z`;
        const { data: existingAlert } = await db.from('admin_alerts')
          .select('id').eq('alert_type', 'billing_schedule_missing')
          .gte('created_at', dayStart).limit(1);
        if (!existingAlert || existingAlert.length === 0) {
          await db.from('admin_alerts').insert({
            alert_type: 'billing_schedule_missing',
            severity: 'warning',
            message: `${stranded.length} active self-pay enrollment(s) carry a tuition balance with no active billing schedule.`,
            metadata: { enrollments: stranded },
          });
        }
      }
    }
  } catch {
    // The reconciliation leg never breaks the monitoring report itself.
  }

  // QuickBooks → ledger reconciliation (lib/billing/quickbooks-ledger-sync.ts):
  // QuickBooks is the system of record, but the ledger only ever learned
  // about invoices the platform itself issued — invoices created directly
  // in QuickBooks never entered billing_invoices, so their payments were
  // invisible and a fully-paid student could stay locked (Angel
  // Damian-Martinez, Jan 2027). Reconcile FIRST, so the hold-release sweep
  // below always decides on records that match QuickBooks truth.
  let ledgerSync: unknown = null;
  try {
    const { runQuickBooksLedgerSync } = await import('@/lib/billing/quickbooks-ledger-sync');
    ledgerSync = await runQuickBooksLedgerSync(db);
  } catch {
    // Reconciliation failure never breaks the monitoring report; the
    // release sweep still runs on the best records available.
    ledgerSync = { error: 'QuickBooks ledger reconciliation needs review.' };
  }

  // Billing access hold auto-release sweep (lib/billing/access-hold.ts):
  // the safety net behind the QuickBooks/PayPal payment hooks. Every held
  // student is re-evaluated against the platform ledger and, when a
  // QuickBooks customer mapping exists, QuickBooks' own open-invoice
  // balance — a settled student is released with no admin action.
  let holdsReleased = 0;
  try {
    const { getBillingHold, releaseBillingHoldIfSettled } = await import('@/lib/billing/access-hold');
    const heldUserIds = new Set<string>();
    const [{ data: heldCosmetology }, { data: heldBarber }, { data: heldSchedules }] = await Promise.all([
      db.from('cosmetology_subscriptions').select('user_id').eq('payment_status', 'suspended').limit(100),
      db.from('barber_subscriptions').select('user_id').eq('payment_status', 'suspended').limit(100),
      db.from('billing_schedules').select('customer_external_key, fulfillment_payload').eq('dunning_status', 'suspended').limit(100),
    ]);
    for (const row of heldCosmetology ?? []) if (row.user_id) heldUserIds.add(row.user_id);
    for (const row of heldBarber ?? []) if (row.user_id) heldUserIds.add(row.user_id);
    for (const row of heldSchedules ?? []) {
      const key = row.customer_external_key as string | null;
      const payload = row.fulfillment_payload as Record<string, unknown> | null;
      if (key?.startsWith('user:')) heldUserIds.add(key.slice('user:'.length));
      else if (typeof payload?.user_id === 'string') heldUserIds.add(payload.user_id);
    }
    const { loadQuickBooksConfig, quickBooksRequest } = await import('@/lib/integrations/quickbooks-client');
    const qbConfig = await loadQuickBooksConfig(db).catch(() => null);
    for (const userId of heldUserIds) {
      const hold = await getBillingHold(db, userId);
      if (!hold.held) continue;
      let quickBooksOpenPastDueCents: number | null = null;
      if (qbConfig) {
        const { data: mapping } = await db
          .from('billing_invoices')
          .select('provider_payload')
          .eq('provider', 'quickbooks')
          .eq('customer_external_key', `user:${userId}`)
          .not('provider_payload', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        const qbCustomerId = (mapping?.provider_payload as any)?.CustomerRef?.value;
        if (qbCustomerId) {
          const result = await quickBooksRequest<any>(
            db,
            qbConfig,
            `query?query=${encodeURIComponent(
              `select * from Invoice where CustomerRef = '${qbCustomerId}' and Balance > '0'`,
            )}`,
          ).catch(() => null);
          if (result) {
            quickBooksOpenPastDueCents = ((result?.QueryResponse?.Invoice ?? []) as any[])
              .filter((inv) => typeof inv?.DueDate === 'string' && inv.DueDate < today)
              .reduce((sum, inv) => sum + Math.round(Number(inv?.Balance ?? 0) * 100), 0);
          }
        }
      }
      const released = await releaseBillingHoldIfSettled(db, userId, { quickBooksOpenPastDueCents });
      if (released) holdsReleased += 1;
    }
  } catch {
    // The release sweep never breaks the monitoring report itself.
  }

  return NextResponse.json({
    success: true,
    timestamp: new Date().toISOString(),
    results: {
      ledgerSync,
      holdsReleased,
      missingScheduleEnrollments,
      activeSchedules: scheduleRows.filter((row: any) => row.status === 'active').length,
      awaitingPayPalAuthorization: scheduleRows.filter((row: any) =>
        row.collection_mode === 'automatic' && row.provider_status !== 'active').length,
      upcomingManualInvoices: scheduleRows.filter((row: any) =>
        row.status === 'active' && row.collection_mode === 'manual_invoice' &&
        row.next_invoice_date >= today && row.next_invoice_date <= inTwoDays).length,
      pastDueInvoices: invoiceRows.filter((row: any) => row.status === 'past_due' ||
        (row.status === 'open' && row.due_at && row.due_at < today)).length,
      truncated: scheduleRows.length === 1000 || invoiceRows.length === 1000,
    },
  });
}

export const GET = withRuntime(withApiAudit('/api/cron/payment-monitoring', _GET, { actor_type: 'cron' }));
