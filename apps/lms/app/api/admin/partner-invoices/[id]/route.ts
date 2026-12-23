import { NextResponse } from 'next/server';
import { apiRequireRoles } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { markPartnerInvoicePaid } from '@/lib/billing/partner-invoices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Admin records that a partner invoice was paid on the QuickBooks or
 * PayPal rails. The payment reference (QuickBooks bill-payment id or
 * PayPal transaction id) is required so a 'paid' status always points at
 * the real payment — partners themselves can never set it (the
 * partner_invoices RLS policies exclude 'paid' from partner updates).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await apiRequireRoles(request, ['admin', 'super_admin', 'staff']);
  if (actor.error) return actor.error;

  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (body?.action !== 'mark_paid') {
    return NextResponse.json({ error: 'Unknown invoice action.' }, { status: 400 });
  }
  const paymentProvider = body?.payment_provider;
  if (paymentProvider !== 'quickbooks' && paymentProvider !== 'paypal') {
    return NextResponse.json(
      { error: 'Payment provider must be QuickBooks or PayPal.' },
      { status: 400 },
    );
  }

  try {
    const db = await requireAdminClient();
    const invoice = await markPartnerInvoicePaid(db, {
      id,
      paymentProvider,
      paymentReference: String(body?.payment_reference || ''),
    });
    if (!invoice) {
      return NextResponse.json(
        { error: 'Invoice not found, or it is already paid or void.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ invoice });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Invoice could not be updated.' },
      { status: 400 },
    );
  }
}
