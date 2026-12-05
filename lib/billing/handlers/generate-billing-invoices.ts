import { NextRequest, NextResponse } from 'next/server';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { deliverImplementationInvoice } from '@/lib/billing/deliver-implementation-invoice';
import { nextInvoiceDate, type BillingCadence } from '@/lib/billing/schedule';
import { apprenticeInvoiceAmount } from '@/lib/billing/tuition-final-installment';
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const db = await requireAdminClient();
  const today = new Date().toISOString().slice(0, 10);
  const { data: schedules, error } = await db
    .from('billing_schedules')
    .select('*')
    .eq('provider', 'quickbooks')
    .eq('collection_mode', 'manual_invoice')
    .eq('status', 'active')
    .lte('next_invoice_date', today)
    .limit(100);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const provider = createQuickBooksBillingProvider(db);
  const results: Array<{ scheduleId: string; ok: boolean; error?: string }> = [];
  for (const schedule of schedules || []) {
    try {
      const tuitionBalance = schedule.fulfillment_payload?.remaining_tuition_cents;
      if (tuitionBalance !== undefined && (!Number.isSafeInteger(tuitionBalance) || tuitionBalance <= 0))
        throw new Error('The remaining tuition balance must be reconciled before another invoice is issued.');
      const capped = Number.isSafeInteger(tuitionBalance) && tuitionBalance > 0;
      const installment = apprenticeInvoiceAmount(schedule);
      const amountCents = capped ? Math.min(installment, tuitionBalance) : installment;
      const invoice = await provider.createManualInvoice({
        idempotencyKey: `schedule:${schedule.id}:${schedule.next_invoice_date}`,
        billingScheduleId: schedule.id,
        customer: {
          externalKey: schedule.customer_external_key,
          displayName: schedule.customer_name,
          email: schedule.customer_email,
        },
        lines: [
          {
            canonicalKey: schedule.canonical_product_key,
            name: schedule.product_name,
            description: schedule.product_description || undefined,
            quantity: 1,
            unitAmountCents: amountCents,
          },
        ],
        dueDate: schedule.next_invoice_date,
        memo: `Scheduled ${schedule.cadence} Elevate invoice`,
        fulfillment: schedule.fulfillment_type
          ? {
              type: schedule.fulfillment_type,
              payload: { ...schedule.fulfillment_payload, amount_cents: amountCents },
            }
          : undefined,
      });
      if (schedule.fulfillment_type === 'implementation_installment') {
        await deliverImplementationInvoice(db, schedule, invoice.providerInvoiceId, amountCents);
      }
      const remaining =
        schedule.remaining_invoices == null ? null : Math.max(0, schedule.remaining_invoices - 1);
      const balanceAfterInvoice = capped ? tuitionBalance - amountCents : null;
      const completed = remaining === 0 || balanceAfterInvoice === 0;
      const update = await db
        .from('billing_schedules')
        .update({
          remaining_invoices: remaining,
          ...(capped ? { fulfillment_payload: { ...schedule.fulfillment_payload, remaining_tuition_cents: balanceAfterInvoice } } : {}),
          status: completed ? 'completed' : 'active',
          next_invoice_date: completed
            ? schedule.next_invoice_date
            : nextInvoiceDate(schedule.next_invoice_date, schedule.cadence as BillingCadence),
          updated_at: new Date().toISOString(),
        })
        .eq('id', schedule.id)
        .eq('next_invoice_date', schedule.next_invoice_date)
        .eq('status', 'active');
      if (update.error) throw new Error(update.error.message);
      results.push({ scheduleId: schedule.id, ok: true });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Unknown billing error';
      logger.error('[billing-schedule] invoice generation failed', cause, {
        scheduleId: schedule.id,
      });
      results.push({ scheduleId: schedule.id, ok: false, error: message });
    }
  }

  const failed = results.filter((result) => !result.ok).length;
  return NextResponse.json(
    { ok: failed === 0, processed: results.length, failed, results },
    { status: failed ? 207 : 200 },
  );
}
