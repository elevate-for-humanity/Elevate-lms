import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { markEarningPaid } from '@/lib/hub-operator/earnings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Finance-side paid marking for an operator earnings entry. Grant-admin
 * only: the operator reads his ledger and can never mark his own pay
 * paid. This is Elizabeth's side of the ledger by design.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guarded = await guardOperatorApi(request, { grantAdmin: true });
  if ('error' in guarded) return guarded.error;
  const { id } = await params;
  try {
    await markEarningPaid(guarded.ctx.db, id, guarded.ctx.userId);
  } catch {
    return NextResponse.json({ error: 'The earnings entry could not be marked paid.' }, { status: 503 });
  }
  return NextResponse.json({ id, status: 'paid' });
}
