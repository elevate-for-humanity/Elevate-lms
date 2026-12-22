import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Affirm/BNPL checkout is retired. Only immediate full payment is allowed. */
export async function POST() {
  return NextResponse.json(
    { error: 'Affirm and BNPL checkout are disabled. Pay the full amount immediately.' },
    { status: 410 },
  );
}
