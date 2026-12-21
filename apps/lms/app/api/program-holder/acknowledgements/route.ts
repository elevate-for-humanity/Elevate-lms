// pre-auth-registry: exempt - requireProgramHolder verifies the authenticated user and active holder relationship before any acknowledgement write.
import { createHash } from 'node:crypto';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { ACHIEVE_HOLDER_ID, achieveCnaAgreements, achieveCnaRevisionId } from '@/lib/program-holder/achieve-cna-agreements';
import { checkAndSendOnboardingCompleteEmail } from '@/lib/program-holder/onboarding-complete';

export async function POST(request: Request) {
  const ctx = await requireProgramHolder({ allowPendingApproval: true });
  if (ctx.mode !== 'holder')
    return NextResponse.json({ error: 'Program Holder session required.' }, { status: 403 });
  const body = await request.json().catch(() => ({}));
  if (body?.handbook === true) {
    const fullName: string = typeof body.typedSignature === 'string' ? body.typedSignature.trim() : '';
    if (body.handbookVersion !== 'v1' || body.electronicConsent !== true ||
        fullName.length < 2 || fullName.length > 160 || Array.from(fullName).some((character) => {
          const code = character.charCodeAt(0);
          return code <= 31 || code === 127;
        })) {
      return NextResponse.json({ error: 'Open the Handbook, type your full legal name, and check the electronic consent box.' }, { status: 400 });
    }
    const requestHeaders = await headers();
    // A stable receipt ID makes double-clicks and retries idempotent without modifying old acknowledgements.
    const hash = createHash('sha256').update(`program-holder-handbook:v1:${ctx.user.id}`).digest('hex');
    const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const { error: recordError } = await ctx.db.from('program_holder_acknowledgements').insert({
      id, user_id: ctx.user.id, document_type: 'handbook_signature_v1', full_name: fullName,
      title: 'Program Holder Handbook v1 — typed electronic signature with consent',
      ip_address: requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() || '0.0.0.0',
      user_agent: requestHeaders.get('user-agent') || 'unknown',
    });
    if (recordError && recordError.code !== '23505') {
      return NextResponse.json({ error: 'Your handbook signature could not be saved. Please try again.' }, { status: 500 });
    }
    const { data: receipt, error: receiptError } = await ctx.db.from('program_holder_acknowledgements')
      .select('id, acknowledged_at').eq('id', id).eq('user_id', ctx.user.id)
      .eq('document_type', 'handbook_signature_v1').maybeSingle();
    if (receiptError || !receipt?.acknowledged_at) {
      return NextResponse.json({ error: 'Your signature could not be verified. Reload to check its status.' }, { status: 503 });
    }
    return NextResponse.json({ ok: true, signedAt: receipt.acknowledged_at });
  }
  const allowedTypes = ['rights', 'nda', 'non_compete', 'enchanted_hearts_referral_terms'];
  const requiresSeparateNda = ctx.holderId === ACHIEVE_HOLDER_ID;
  const types = allowedTypes.filter((type) => body?.[type] === true &&
    !(requiresSeparateNda && (type === 'nda' || type === 'non_compete')));
  if (requiresSeparateNda && body?.nda === true && !types.length) {
    return NextResponse.json({ error: 'Sign your separate CNA NDA on the Agreements page.' }, { status: 409 });
  }
  if (!types.length)
    return NextResponse.json({ error: 'Select at least one agreement to sign.' }, { status: 400 });
  const typedName = typeof body?.typedSignature === 'string' ? body.typedSignature.trim() : '';
  if (requiresSeparateNda) {
    if (typedName.length < 2 || typedName.length > 160 || body?.electronicConsent !== true) {
      return NextResponse.json({ error: 'Type your name and consent to sign electronically.' }, { status: 400 });
    }
    const { data: holder, error } = await ctx.db.from('program_holders')
      .select('features,status,approved_at').eq('id', ctx.holderId).maybeSingle();
    if (error) return NextResponse.json({ error: 'Agreement readiness could not be checked.' }, { status: 503 });
    const revisionId = achieveCnaRevisionId(holder?.features);
    if (!holder?.approved_at || !['active', 'approved', 'approved_pending_mou'].includes(holder.status) ||
        !achieveCnaAgreements(holder.features)?.signingArtifactComplete || !revisionId ||
        revisionId !== body?.cnaRevisionId) {
      return NextResponse.json({ error: 'Open your current published CNA agreements before signing.' }, { status: 409 });
    }
  }
  const requestHeaders = await headers();
  for (const documentType of types) {
    // Duplicate-tolerant existence check (order + limit(1), the handbook
    // pattern): duplicate rows for (user_id, document_type) made a bare
    // .maybeSingle() error, and this route returned 503 — a holder with
    // duplicates could not even re-sign her way out of the loop.
    const { data: existing, error: lookupError } = await ctx.db
      .from('program_holder_acknowledgements')
      .select('id')
      .eq('user_id', ctx.user.id)
      .eq('document_type', documentType)
      .order('acknowledged_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lookupError) return NextResponse.json({ error: 'Acknowledgements could not be checked.' }, { status: 503 });
    if (!existing) {
      // Idempotent write, like the handbook path above: a deterministic
      // id per (user_id, document_type) makes double-clicks, retries and
      // concurrent re-signs collapse onto the existing row (23505)
      // instead of inserting a duplicate.
      const hash = createHash('sha256').update(`program-holder-acknowledgement:v1:${ctx.user.id}:${documentType}`).digest('hex');
      const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
      const { error: insertError } = await ctx.db.from('program_holder_acknowledgements').insert({
        id,
        user_id: ctx.user.id,
        document_type: documentType,
        full_name: requiresSeparateNda ? typedName : ctx.profile.full_name,
        title: 'Program Holder',
        ip_address: requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() || '0.0.0.0',
        user_agent: requestHeaders.get('user-agent') || 'unknown',
      });
      if (insertError && insertError.code !== '23505') return NextResponse.json({ error: 'Acknowledgement could not be saved. Please retry.' }, { status: 500 });
    }
  }
  await checkAndSendOnboardingCompleteEmail(ctx.db, ctx.user.id);
  return NextResponse.json({ ok: true });
}
