// pre-auth-registry: exempt - requireCurrentHostShopPartner enforces the authenticated host shop and partner scope.
import { NextResponse } from 'next/server';
import { requireCurrentHostShopPartner } from '@/lib/partners/current-host-shop';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { transitionPartnerInvoice } from '@/lib/billing/partner-invoices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = await applyRateLimit(request, 'strict');
  if (limited) return limited;
  const { db, partner } = await requireCurrentHostShopPartner();
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const action = body?.action === 'send' || body?.action === 'void' ? body.action : null;
  if (!action) return NextResponse.json({ error: 'Unknown invoice action.' }, { status: 400 });

  try {
    const invoice = await transitionPartnerInvoice(db, {
      kind: 'host_shop',
      partnerId: partner.id,
      id,
      action,
    });
    if (!invoice) {
      return NextResponse.json(
        { error: 'Invoice not found, or it can no longer change state.' },
        { status: 409 },
      );
    }
    return NextResponse.json({ invoice });
  } catch {
    return NextResponse.json({ error: 'Invoice could not be updated.' }, { status: 500 });
  }
}
