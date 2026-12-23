// pre-auth-registry: exempt - requireCurrentHostShopPartner enforces the authenticated host shop and partner scope.
import { NextResponse } from 'next/server';
import { requireCurrentHostShopPartner } from '@/lib/partners/current-host-shop';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import {
  createPartnerInvoice,
  listPartnerInvoices,
  parsePartnerLineItems,
  validateDueDate,
} from '@/lib/billing/partner-invoices';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const { db, partner } = await requireCurrentHostShopPartner();
  try {
    const invoices = await listPartnerInvoices(db, 'host_shop', partner.id);
    return NextResponse.json({ invoices });
  } catch {
    return NextResponse.json({ error: 'Invoices could not load.' }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const limited = await applyRateLimit(request, 'strict');
  if (limited) return limited;
  const { db, partner, user } = await requireCurrentHostShopPartner();
  const body = await request.json().catch(() => null);

  const parsed = parsePartnerLineItems(body?.lineItems);
  if ('error' in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const due = validateDueDate(body?.dueAt);
  if ('error' in due) return NextResponse.json({ error: due.error }, { status: 400 });

  const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
  if (notes.length > 2000) {
    return NextResponse.json({ error: 'Notes must be 2000 characters or fewer.' }, { status: 400 });
  }

  try {
    const invoice = await createPartnerInvoice(db, {
      kind: 'host_shop',
      partnerId: partner.id,
      partnerName: partner.name || '',
      createdBy: user.id,
      lineItems: parsed.items,
      dueAt: due.dueAt,
      notes: notes || null,
    });
    return NextResponse.json({ invoice }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Invoice could not be saved.' }, { status: 500 });
  }
}
