// pre-auth-registry: exempt — requireOwnedTaxReturn verifies the session and return ownership before any read or write.
import { NextRequest } from 'next/server';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  recordTaxReturnEvent,
  requireOwnedTaxReturn,
} from '@/lib/tax-software/server/return-access';
import {
  IRS_PAYMENT_AGREEMENT_URL,
  TAX_PAYMENT_CHANNELS,
  remainingBalanceCents,
  validateTaxPaymentReport,
} from '@/lib/tax-software/tax-payments';
import {
  canTransitionTracker,
  deriveTrackerState,
  withTrackerState,
} from '@/lib/tax-software/workspace';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Paying tax owed, inside the software. The money itself moves only
 * between the customer and the IRS through IRS-authorized channels —
 * this route hands the customer the channels and records the IRS-issued
 * confirmation reference back onto the return's audit trail. It never
 * takes, holds, or routes the customer's tax payment.
 */
function amountOwedCents(taxReturn: { return_json: unknown }): number {
  const calculation = (taxReturn.return_json as { calculation?: { amountOwed?: unknown } } | null)
    ?.calculation;
  const owed = typeof calculation?.amountOwed === 'number' ? calculation.amountOwed : 0;
  return Math.max(0, Math.round(owed * 100));
}

export async function GET(req: NextRequest) {
  const ctx = await requireOwnedTaxReturn(req.nextUrl.searchParams.get('returnId'));
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  const { data, error } = await supabase
    .from('tax_liability_payments')
    .select('id,channel,amount_cents,confirmation_reference,status,paid_on,created_at')
    .eq('tax_return_id', taxReturn.id)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false });
  if (error) return taxJson({ error: 'Unable to load payments' }, { status: 500 });
  const owed = amountOwedCents(taxReturn);
  const payments = (data ?? []).map((p) => ({ ...p, amountCents: p.amount_cents }));
  return taxJson({
    amountOwedCents: owed,
    channels: TAX_PAYMENT_CHANNELS,
    installmentAgreementUrl: IRS_PAYMENT_AGREEMENT_URL,
    payments: data ?? [],
    remainingCents: remainingBalanceCents(owed, payments),
  });
}

export async function POST(req: NextRequest) {
  const limited = await applyRateLimit(req, 'api');
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return taxJson({ error: 'Invalid request' }, { status: 400 });
  if (body.action !== 'record_payment') {
    return taxJson({ error: 'Unknown action' }, { status: 400 });
  }
  const ctx = await requireOwnedTaxReturn(body.returnId);
  if ('error' in ctx) return ctx.error;
  const { supabase, user, taxReturn } = ctx;
  const owed = amountOwedCents(taxReturn);
  if (owed <= 0) {
    return taxJson(
      { error: 'This return does not show an amount owed. Calculate the return first.' },
      { status: 409 },
    );
  }
  const { data: existing } = await supabase
    .from('tax_liability_payments')
    .select('amount_cents')
    .eq('tax_return_id', taxReturn.id)
    .eq('user_id', user.id);
  const alreadyPaid = (existing ?? []).reduce((sum, p) => sum + p.amount_cents, 0);
  const validated = validateTaxPaymentReport({
    channel: body.channel,
    amountCents: body.amountCents,
    confirmationReference: body.confirmationReference,
    amountOwedCents: owed - alreadyPaid,
  });
  if ('error' in validated) return taxJson({ error: validated.error }, { status: 400 });
  const paidOn =
    typeof body.paidOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paidOn)
      ? body.paidOn
      : new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('tax_liability_payments')
    .insert({
      tax_return_id: taxReturn.id,
      user_id: user.id,
      channel: validated.channel,
      amount_cents: validated.amountCents,
      confirmation_reference: validated.confirmationReference,
      status: 'reported_paid',
      paid_on: paidOn,
    })
    .select('id,channel,amount_cents,confirmation_reference,status,paid_on,created_at')
    .single();
  if (error) return taxJson({ error: 'Unable to record the payment' }, { status: 500 });
  await recordTaxReturnEvent(supabase, {
    returnId: taxReturn.id,
    userId: user.id,
    eventType: 'tax_payment_recorded',
    detail: {
      paymentId: data.id,
      channel: validated.channel,
      amountCents: validated.amountCents,
      confirmationReference: validated.confirmationReference,
    },
  });
  const remaining = remainingBalanceCents(owed, [
    ...(existing ?? []).map((p) => ({ amountCents: p.amount_cents })),
    { amountCents: validated.amountCents },
  ]);
  // Advance the tracker only when the balance is fully covered and the
  // tracker's own transition rules allow it from the current state; the
  // payment row + audit event are the record either way.
  let trackerAdvanced = false;
  if (remaining === 0) {
    const current = deriveTrackerState(taxReturn.return_json as Record<string, unknown>);
    if (canTransitionTracker(current, 'amount_paid')) {
      const { error: updateError } = await supabase
        .from('tax_returns')
        .update({
          return_json: withTrackerState(
            taxReturn.return_json as Record<string, unknown>,
            'amount_paid',
            'taxpayer',
          ),
          updated_at: new Date().toISOString(),
        })
        .eq('id', taxReturn.id)
        .eq('created_by_user_id', user.id);
      trackerAdvanced = !updateError;
    }
  }
  return taxJson({ payment: data, remainingCents: remaining, trackerAdvanced });
}
