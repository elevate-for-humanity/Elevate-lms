import { logger } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { APPRENTICESHIP_AGREEMENT, getRequiredAgreementsForProgram, isApprenticeshipProgram } from '@/lib/legal/requiredAgreements';
import { recordAgreementAcceptance } from '@/lib/legal/recordAgreementAcceptance';
import { getUserEnrollments } from '@/lib/enrollments/getUserEnrollments';
import { selectOnboardingEnrollment } from '@/lib/learner/onboarding-enrollment';
import { apiRequireRoles } from '@/lib/admin/guards';
import { requireAdminClient } from '@/lib/supabase/admin';
import { ensureApplicationEnrollmentLink } from '@/lib/enrollment/application-enrollment-link';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export async function POST(req: NextRequest) {
  const rateLimited = await applyRateLimit(req, 'api');
  if (rateLimited) return rateLimited;
  try {
    // Employment or administrator authority alone is not learner membership.
    const actor = await apiRequireRoles(req, [
      'student', 'learner', 'apprentice', 'barber_apprentice', 'cosmetology_apprentice',
    ], { adminOverride: false });
    if (actor.error) return actor.error;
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

    if (!user || actor.id !== user.id) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const { agreement_type, document_version } = await req.json();

    if (!agreement_type || !document_version) {
      return NextResponse.json({ error: 'Missing fields' }, { status: 400 });
    }

    // Get user profile for role
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role,full_name')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Learner profile could not be verified' }, { status: 503 });
    }
    const enrollmentResult = await getUserEnrollments(user.id);
    if (enrollmentResult.error) {
      return NextResponse.json({ error: 'Learner enrollment could not be verified' }, { status: 503 });
    }
    const primaryEnrollment = selectOnboardingEnrollment(enrollmentResult.enrollments);
    // Best-effort repair of the application ↔ enrollment link before
    // recording. Agreement recording and onboarding consumers resolve the
    // application through applications.enrollment_id; enrollments created
    // outside the approval pipeline (or repaired by hand) can leave that
    // column NULL, which previously hard-failed signing. A missing or
    // unresolvable link must never block a legitimate signature — the
    // resolver heals the link when it can and reports instead of throwing.
    if (primaryEnrollment?.enrollment_id) {
      try {
        const adminDb = await requireAdminClient();
        if (adminDb) {
          await ensureApplicationEnrollmentLink(adminDb, {
            userId: user.id,
            enrollmentId: primaryEnrollment.enrollment_id,
            programId: primaryEnrollment.program_id ?? null,
          });
        }
      } catch (linkError) {
        logger.error(
          'Application enrollment link check failed (non-fatal)',
          linkError instanceof Error ? linkError : undefined,
        );
      }
    }
    // Match the learner workspace requirements without changing employment
    // agreements or the primary role retained in the signature audit trail.
    const allowedAgreements = [...getRequiredAgreementsForProgram('student', primaryEnrollment?.program_slug)];
    // The apprentice documents portal can require this signature independently
    // of the primary learner onboarding program.
    if (agreement_type === APPRENTICESHIP_AGREEMENT.type && enrollmentResult.enrollments.some((row) =>
      row.source_table === 'program_enrollments' &&
      ['active', 'enrolled', 'in_progress', 'pending'].includes(row.status.toLowerCase()) &&
      isApprenticeshipProgram(row.program_slug),
    )) {
      allowedAgreements.push(APPRENTICESHIP_AGREEMENT);
    }
    const allowed = allowedAgreements.find(
      (item) => item.type === agreement_type && item.version === document_version,
    );
    if (!allowed || !user.email) return NextResponse.json({ error: 'Agreement is not required for this account' }, { status: 400 });
    const result = await recordAgreementAcceptance({
      supabase,
      userId: user.id,
      userEmail: user.email,
      userRole: profile?.role || 'student',
      agreementType: allowed.type,
      documentVersion: allowed.version,
      signerName: profile?.full_name || user.user_metadata?.full_name || user.email.split('@')[0],
      signerEmail: user.email,
      signatureMethod: 'checkbox',
      ipAddress: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown',
      userAgent: req.headers.get('user-agent') || 'unknown',
      context: 'learner_portal',
    });
    if (!result.success) return NextResponse.json({ error: result.error || 'Failed to save agreement' }, { status: 500 });

    return NextResponse.json({ success: true });
  } catch (err: any) {
    logger.error('Accept agreement failed', err instanceof Error ? err : undefined);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
