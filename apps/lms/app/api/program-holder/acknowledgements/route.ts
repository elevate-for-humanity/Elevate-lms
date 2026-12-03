// pre-auth-registry: exempt - requireProgramHolder verifies the authenticated user and active holder relationship before any acknowledgement write.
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
  const allowedTypes = ['handbook', 'rights', 'nda', 'non_compete', 'enchanted_hearts_referral_terms'];
  const requiresSeparateNda = ctx.holderId === ACHIEVE_HOLDER_ID;
  const types = allowedTypes.filter((type) => body?.[type] === true && !(requiresSeparateNda && type === 'nda'));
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
    const { data: existing, error: lookupError } = await ctx.db
      .from('program_holder_acknowledgements')
      .select('id')
      .eq('user_id', ctx.user.id)
      .eq('document_type', documentType)
      .maybeSingle();
    if (lookupError) return NextResponse.json({ error: 'Acknowledgements could not be checked.' }, { status: 503 });
    if (!existing) {
      const { error: insertError } = await ctx.db.from('program_holder_acknowledgements').insert({
        user_id: ctx.user.id,
        document_type: documentType,
        full_name: requiresSeparateNda ? typedName : ctx.profile.full_name,
        title: 'Program Holder',
        ip_address: requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() || '0.0.0.0',
        user_agent: requestHeaders.get('user-agent') || 'unknown',
      });
      if (insertError) return NextResponse.json({ error: 'Acknowledgement could not be saved. Please retry.' }, { status: 500 });
    }
  }
  await checkAndSendOnboardingCompleteEmail(ctx.db, ctx.user.id);
  return NextResponse.json({ ok: true });
}
