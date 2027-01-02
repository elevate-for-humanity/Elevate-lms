import { isInvictaPlayRequest } from '@/lib/invicta/play-distribution';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { getVerifiedUser } from '@/lib/auth/resolve-session';
import { extractRequestMetadata } from '@/lib/legal/recordAgreementAcceptance';
import { startAppTrial } from '@/lib/trial/start-app-trial';
import { INVICTA_APP_SLUG } from '@/lib/invicta/plans';
import { INVICTA_TRIAL } from '@/lib/invicta/credit-policy';
import {
  invictaAddendumReference,
  invictaAgreementReference,
  recordInvictaAddendumAcceptance,
  recordInvictaAgreementAcceptance,
} from '@/lib/invicta/agreement';
import { INVICTA_REFUND_POLICY_URL } from '@/lib/invicta/refund-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Start the Invicta free trial: 14 days, with the trial credit grant
 * written to the credit ledger by the trial wallet RPC. The Invicta User
 * Agreement must be accepted in this request and is recorded through the
 * clickwrap ledger BEFORE the trial starts — no acceptance, no trial.
 * When the window ends without a paid subscription, the shared access
 * gate (lib/invicta/access.ts) stops studio work: that is the shutoff.
 * Before launch day (December 27, 2026) this recorded a HELD trial
 * instead — status 'held', the place saved, the 14-day window plus its
 * credit grant beginning on launch day (lib/invicta/trial-hold.ts).
 * Since launch, trials start live and immediately.
 */
export async function POST(request: NextRequest) {
  if(isInvictaPlayRequest(request.headers))return NextResponse.json({error:'Purchases and trial activation are unavailable in the Android app.'},{status:403});
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return NextResponse.json(
      {
        error: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Authentication verification is temporarily unavailable. Retry shortly.',
      },
      { status: 503, headers: { 'Retry-After': '30' } },
    );
  }
  const user = verifiedSession.user;
  if (!user?.id || !user.email)
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  if (body.agreementAccepted !== true) {
    return NextResponse.json(
      {
        error: 'Accept the Invicta User Agreement to start your free trial.',
        ...invictaAgreementReference(),
        refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
      },
      { status: 400 },
    );
  }
  if (body.addendumAccepted !== true) {
    return NextResponse.json(
      {
        error:
          'Accept the Invicta User Agreement Addendum to start your free trial. The addendum covers the grades of site, credit ceilings and automatic upgrades, business use, and lost work.',
        ...invictaAddendumReference(),
      },
      { status: 400 },
    );
  }

  const db = await requireAdminClient();
  const { data: profile } = await db
    .from('profiles')
    .select('full_name, role')
    .eq('id', user.id)
    .maybeSingle();
  const { ipAddress, userAgent } = extractRequestMetadata(request.headers);
  const acceptance = await recordInvictaAgreementAcceptance(db, {
    userId: user.id,
    userEmail: user.email,
    userRole: profile?.role || 'customer',
    signerName:
      (typeof body.signerName === 'string' && body.signerName.trim()) ||
      profile?.full_name ||
      String(user.user_metadata?.full_name || user.email.split('@')[0]),
    ipAddress,
    userAgent,
    context: 'invicta_trial',
  });
  if (!acceptance.success) {
    return NextResponse.json(
      { error: 'Your Invicta User Agreement acceptance could not be recorded. The trial was not started.' },
      { status: 500 },
    );
  }
  const addendumAcceptance = await recordInvictaAddendumAcceptance(db, {
    userId: user.id,
    userEmail: user.email,
    userRole: profile?.role || 'customer',
    signerName:
      (typeof body.signerName === 'string' && body.signerName.trim()) ||
      profile?.full_name ||
      String(user.user_metadata?.full_name || user.email.split('@')[0]),
    ipAddress,
    userAgent,
    context: 'invicta_trial',
  });
  if (!addendumAcceptance.success) {
    return NextResponse.json(
      { error: 'Your Invicta User Agreement Addendum acceptance could not be recorded. The trial was not started.' },
      { status: 500 },
    );
  }

  const result = await startAppTrial(user.id, INVICTA_APP_SLUG, supabase);
  if (result.status === 'error') {
    return NextResponse.json({ error: result.message }, { status: 500 });
  }
  if (result.status === 'unauthenticated') {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  return NextResponse.json({
    status: result.status,
    trialDays: INVICTA_TRIAL.days,
    trialCredits: INVICTA_TRIAL.credits,
    trialWorkCredits: INVICTA_TRIAL.workCredits,
    ...(result.status === 'started' ? { trialEndsAt: result.trialEndsAt } : {}),
    ...(result.status === 'held'
      ? { trialStartsAt: result.trialStartsAt, trialEndsAt: result.trialEndsAt }
      : {}),
    ...invictaAgreementReference(),
    ...invictaAddendumReference(),
    refundPolicyUrl: INVICTA_REFUND_POLICY_URL,
  });
}
