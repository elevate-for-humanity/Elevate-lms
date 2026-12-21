import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Affirm/BNPL capture is retired. Only immediate full payment is allowed. */
export async function GET() {
  return NextResponse.json(
    { error: 'Affirm and BNPL checkout are disabled. Pay the full amount immediately.' },
    { status: 410 },
  );
}
