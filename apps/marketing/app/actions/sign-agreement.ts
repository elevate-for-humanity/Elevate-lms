'use server';

import { headers } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import {
  recordAgreementAcceptance,
  type AgreementType,
} from '@/lib/legal/recordAgreementAcceptance';
import { requireProgramHolder } from '@/lib/auth/require-program-holder';
import { requireAdminClient } from '@/lib/supabase/admin';
import { checkAndSendOnboardingCompleteEmail } from '@/lib/program-holder/onboarding-complete';
import {
  ACHIEVE_HOLDER_ID,
  achieveCnaAgreements,
  achieveCnaRevisionId,
  achieveDocumentVersion,
  type AchieveDocument,
} from '@/lib/program-holder/achieve-cna-agreements';
import { holderHasSignedMou, holderMouCountersigned } from '@/lib/program-holder/mou-signatures';
import { paymentAddendum } from '@/lib/program-holder/payment-addendum';
import {
  INSTRUCTOR_CURRICULUM_IP_AGREEMENT_TYPE,
  issueInstructorCurriculumLicense,
  canSignInstructorCurriculumLicense,
  logInstructorLicenseEvent,
} from '@/lib/legal/instructorCurriculumLicense';
import { getApprovedInstructorCurriculumAgreement } from '@/lib/legal/instructorCurriculumAgreementPublication';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export async function signAgreement(data: {
  agreementType: string;
  agreementVersion: string;
  method: 'checkbox' | 'typed' | 'drawn';
  signature?: string;
  typedName?: string;
  studentId?: string;
  renewalLicenseId?: string;
}) {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return { success: false, error: 'Sign-in verification is temporarily unavailable. Please try again shortly.' };
  }
  const user = verifiedSession.user;
  if (!user?.email)
    return { success: false, error: 'You must be signed in to sign this agreement.' };

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name, tenant_id, organization_id, program_holder_id')
    .eq('id', user.id)
    .maybeSingle();

  const signingMou = data.agreementType === 'program_holder_mou';
  const signingAchieveNda = data.agreementType === 'nda' && data.agreementVersion?.startsWith('achieve-cna-');
  // Proprietary-curriculum IP license: only instructors sign it, only the
  // current published version counts, and signing must also issue the
  // version-scoped license row (acceptance alone does not authorize access).
  const signingCurriculumIp =
    data.agreementType === INSTRUCTOR_CURRICULUM_IP_AGREEMENT_TYPE;
  if (signingCurriculumIp && !(await canSignInstructorCurriculumLicense(await requireAdminClient(), user.id, profile?.role || ''))) {
    return { success: false, error: 'Only instructors can sign the instructor license agreement.' };
  }
  const curriculumIpCurrent = signingCurriculumIp
    ? await getApprovedInstructorCurriculumAgreement(await requireAdminClient())
    : null;
  if (signingCurriculumIp && !curriculumIpCurrent) {
    return { success: false, error: 'The approved instructor license agreement is not available to sign.' };
  }
  if (curriculumIpCurrent && data.agreementVersion !== curriculumIpCurrent.version) {
    return { success: false, error: 'The agreement changed. Reload and review the current terms before signing.' };
  }
  let signingPaymentAddendum = false;
  let holderId: string | undefined;
  let achieveSignature: {
    kind: AchieveDocument;
    features: Record<string, unknown>;
    packet: Record<string, unknown>;
    revisionId: string;
    updatedAt: string | null;
  } | undefined;
  if (signingMou || signingAchieveNda) {
    const context = await requireProgramHolder();
    if (context.mode !== 'holder' || context.user.id !== user.id) {
      return { success: false, error: 'Sign the current agreement from your own Program Holder portal.' };
    }
    holderId = context.holderId;
    const { data: holder, error } = await context.db.from('program_holders')
      .select('features,status,approved_at,updated_at').eq('id', holderId).maybeSingle();
    if (error || !holder) return { success: false, error: 'Agreement readiness could not be checked. Please retry.' };

    const addendum = paymentAddendum(holder.features, holderId);
    signingPaymentAddendum = Boolean(signingMou && addendum && data.agreementVersion === addendum.version);
    if (!signingPaymentAddendum && (
      (data.method !== 'typed' && data.method !== 'drawn') ||
      (data.typedName?.trim().length ?? 0) < 2 ||
      (data.method === 'drawn' && !data.signature?.startsWith('data:image/png;base64,'))
    )) {
      return { success: false, error: 'Type or draw your electronic signature before submitting.' };
    }
    if (holderId === ACHIEVE_HOLDER_ID && !signingPaymentAddendum) {
      if (!holder.approved_at || !['active', 'approved', 'approved_pending_mou'].includes(holder.status)) {
        return { success: false, error: 'Your agreement will be available after approval.' };
      }
      const approved = achieveCnaAgreements(holder.features);
      const revisionId = achieveCnaRevisionId(holder.features);
      const kind = signingAchieveNda ? 'nda' : 'mou';
      if (!approved?.signingArtifactComplete || !revisionId ||
          data.agreementVersion !== achieveDocumentVersion(kind, approved.digest, revisionId)) {
        return { success: false, error: 'The finalized CNA agreement is unavailable or changed. Open the current agreement before signing.' };
      }
      achieveSignature = {
        kind,
        features: holder.features,
        packet: approved.packet,
        revisionId,
        updatedAt: holder.updated_at,
      };
    } else if (signingAchieveNda || (!signingPaymentAddendum && data.agreementVersion !== `3.0-${holderId}`)) {
      return { success: false, error: 'The agreement changed. Reload and review the current terms before signing.' };
    }
  }
  const requestHeaders = await headers();
  const ipAddress =
    requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    requestHeaders.get('x-real-ip') ||
    requestHeaders.get('cf-connecting-ip') ||
    '0.0.0.0';
  const userAgent = requestHeaders.get('user-agent') || 'unknown';
  const signerName = String(data.typedName || profile?.full_name || user.email).trim();

  const result = await recordAgreementAcceptance({
    supabase: signingMou || achieveSignature || signingCurriculumIp ? await requireAdminClient() : supabase,
    userId: user.id,
    userEmail: user.email,
    userRole: String(profile?.role || 'student'),
    agreementType: data.agreementType as AgreementType,
    documentVersion: data.agreementVersion || '1.0',
    signerName,
    signerEmail: user.email,
    signatureMethod: data.method,
    signatureTyped: data.method === 'typed' ? signerName : undefined,
    signatureData: data.method === 'drawn' ? data.signature : undefined,
    ipAddress,
    userAgent,
    context: achieveSignature ? `achieve-cna-${achieveSignature.kind}:${achieveSignature.revisionId}` : 'onboarding',
    documentUrl: achieveSignature
      ? `db://public.achieve_cna_packet_revisions/${achieveSignature.revisionId}`
      : undefined,
    organizationId: profile?.organization_id || undefined,
    tenantId: profile?.tenant_id || undefined,
  });

  if (!result.success)
    return { success: false, error: result.error || 'Agreement could not be recorded.' };

  if (signingCurriculumIp && curriculumIpCurrent) {
    const adminDb = await requireAdminClient();
    const expectedHash = curriculumIpCurrent.hash;
    const { data: assignments } = await adminDb
      .from('instructor_assignments')
      .select('course_id,program_id')
      .eq('instructor_id', user.id)
      .eq('active', true);
    const scopeCourseIds = [...new Set((assignments ?? []).map((row: any) => row.course_id).filter(Boolean))].map(String);
    const scopeProgramIds = [...new Set((assignments ?? []).map((row: any) => row.program_id).filter(Boolean))].map(String);
    let license;
    try {
      license = await issueInstructorCurriculumLicense(adminDb, {
        userId: user.id,
        agreementVersion: curriculumIpCurrent.version,
        agreementHash: expectedHash,
        scopeCourseIds,
        programIds: scopeProgramIds,
        signatureReceipt: {
          renewalLicenseId: data.renewalLicenseId,
          acceptanceId: result.id!, signedAt: new Date().toISOString(),
          signerName, signerEmail: user.email, method: data.method,
          signature: data.method === 'drawn' ? data.signature || '' : signerName,
          ipAddress, userAgent,
        },
      });
    } catch (error) {
      return {
        success: false,
        error:
          'Your signature was recorded but the instructor license could not be issued. Sign again to finish activation.',
      };
    }
    await logInstructorLicenseEvent(adminDb, {
      userId: user.id,
      action: 'instructor_curriculum_ip.signed',
      details: {
        agreement_version: curriculumIpCurrent.version,
        agreement_hash: expectedHash,
        license_reference: license.licenseReference,
        already_active: license.alreadyActive,
      },
      ipAddress,
    });
    return {
      success: true,
      id: result.id,
      alreadyExists: result.alreadyExists,
      licenseReference: license.licenseReference,
      timestamp: new Date().toISOString(),
    };
  }

  if (holderId && (achieveSignature || (signingMou && !signingPaymentAddendum))) {
    const db = await requireAdminClient();
    const signedAt = new Date().toISOString();
    if (!result.id) return { success: false, error: 'The signature receipt could not be verified.' };
    const { data: current, error: readError } = await db.from('program_holders')
      .select('id,user_id,features,mou_signed,mou_signed_at,mou_holder_signed_at,mou_status,mou_admin_signed_at,updated_at,status,approved_at')
      .eq('id', holderId).maybeSingle();
    if (readError || !current || current.user_id !== user.id ||
        !current.approved_at || !['approved', 'active', 'approved_pending_mou'].includes(current.status)) {
      return { success: false, error: 'Agreement readiness changed. Reload before signing.' };
    }
    const receiptKey = achieveSignature ? `achieve_cna_signed_${achieveSignature.kind}` : 'program_holder_mou_receipt';
    // The holder-row update below is guarded by the updated_at read
    // above. If anything else writes the holder row in between (admin
    // edit, another sign action, a sync), the guard matches 0 rows and
    // the acceptance receipt exists while mou_holder_signed_at stays
    // unset — the holder reads unsigned forever and re-signing repeats
    // the race. So on a 0-row update, re-read the holder row and retry
    // ONCE, rebuilding the update from the fresh row so the concurrent
    // write is preserved. If the retry also fails, surface a real
    // failure: the signing did not complete.
    let saved: { id: string } | null = null;
    let row: typeof current = current;
    for (let attempt = 0; attempt < 2 && !saved; attempt++) {
      if (attempt > 0) {
        const { data: fresh, error: freshError } = await db.from('program_holders')
          .select('id,user_id,features,mou_signed,mou_signed_at,mou_holder_signed_at,mou_status,mou_admin_signed_at,updated_at,status,approved_at')
          .eq('id', holderId).maybeSingle();
        if (freshError || !fresh || fresh.user_id !== user.id ||
            !fresh.approved_at || !['approved', 'active', 'approved_pending_mou'].includes(fresh.status)) {
          break;
        }
        row = fresh;
      }
      const features = row.features ?? {};
      if (achieveSignature && (achieveCnaRevisionId(features) !== achieveSignature.revisionId ||
          achieveCnaAgreements(features)?.digest !== achieveCnaAgreements(achieveSignature.features)?.digest)) {
        return { success: false, error: 'The agreement changed. Review the current version before signing.' };
      }
      if (features[receiptKey]?.acceptance_id === result.id && features[receiptKey]?.version === data.agreementVersion) {
        return { success: true, id: result.id, alreadyExists: true, timestamp: features[receiptKey].signed_at };
      }
      if (signingMou && holderMouCountersigned(row)) {
        return { success: false, error: 'This agreement has already been countersigned.' };
      }
      const holderSignedAt = signingMou && holderHasSignedMou(row) ? row.mou_holder_signed_at : signedAt;
      const updates = {
        updated_at: signedAt,
        ...(signingMou ? {
          mou_signed: true, mou_signed_at: holderSignedAt, mou_holder_signed_at: holderSignedAt,
          mou_holder_name: signerName, mou_status: 'signed', status: 'active',
        } : {}),
        features: {
          ...features,
          ...(signingMou && !row.mou_holder_signed_at && (row.mou_signed || row.mou_signed_at) && !features.historical_mou_record
            ? { historical_mou_record: { signed: row.mou_signed, signed_at: row.mou_signed_at, status: row.mou_status } } : {}),
          [receiptKey]: {
            ...(achieveSignature ? { packet: achieveSignature.packet, revision_id: achieveSignature.revisionId } : {}),
            version: data.agreementVersion, acceptance_id: result.id, signed_at: signedAt,
          },
        },
      };
      let update = db.from('program_holders').update(updates).eq('id', holderId).eq('user_id', user.id);
      update = row.updated_at === null ? update.is('updated_at', null) : update.eq('updated_at', row.updated_at);
      const attemptResult = await update.select('id').maybeSingle();
      if (!attemptResult.error && attemptResult.data) {
        saved = attemptResult.data;
      }
    }
    if (!saved) {
      return { success: false, error: 'Your signature was recorded, but your holder record could not be updated after a retry, so the signing did not complete. Please contact Elevate support so we can finish recording your MOU signature.' };
    }
    await checkAndSendOnboardingCompleteEmail(db, user.id);
  }

  return {
    success: true,
    id: result.id,
    alreadyExists: result.alreadyExists,
    timestamp: new Date().toISOString(),
  };
}
