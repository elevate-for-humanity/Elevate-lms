import { NextRequest, NextResponse } from 'next/server';
import { guardOperatorApi } from '@/lib/hub-operator/access';
import { loadNdaSignature, recordNdaSignature } from '@/lib/hub-operator/nda';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const guarded = await guardOperatorApi(request);
  if ('error' in guarded) return guarded.error;
  const signature = await loadNdaSignature(guarded.ctx.db, guarded.ctx.userId);
  return NextResponse.json({ signed: signature !== null, signature });
}

/**
 * Sign the operator NDA. The caller signs only for themselves — there is
 * deliberately no target-user field, so view-as can never sign for the
 * operator. A typed full legal name is the signature, matching the
 * platform's typed-signature document flows.
 */
export async function POST(request: NextRequest) {
  const guarded = await guardOperatorApi(request);
  if ('error' in guarded) return guarded.error;
  const body = await request.json().catch(() => ({}));
  const signerName = typeof body?.signerName === 'string' ? body.signerName.trim() : '';
  const signatureData = typeof body?.signatureData === 'string' ? body.signatureData.trim() : '';
  if (!signerName || !signatureData || body?.agreed !== true)
    return NextResponse.json({ error: 'Type your full legal name as your signature and confirm that you agree.' }, { status: 400 });
  if (signatureData.toLowerCase() !== signerName.toLowerCase())
    return NextResponse.json({ error: 'Your typed signature must match your full legal name.' }, { status: 400 });

  const existing = await loadNdaSignature(guarded.ctx.db, guarded.ctx.userId);
  if (existing) return NextResponse.json({ signed: true, signature: existing, unchanged: true });

  const forwardedFor = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
  try {
    const signature = await recordNdaSignature(guarded.ctx.db, {
      userId: guarded.ctx.userId,
      signerName,
      signatureData,
      ipAddress: forwardedFor,
      userAgent: request.headers.get('user-agent'),
    });
    return NextResponse.json({ signed: true, signature }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'The signature could not be recorded.' }, { status: 503 });
  }
}
