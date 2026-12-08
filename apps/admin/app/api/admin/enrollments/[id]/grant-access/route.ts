/**
 * POST /api/admin/enrollments/[id]/grant-access
 *
 * Sets access_granted_at on a program_enrollment row and sends the student
 * an email notifying them their access is live.
 *
 * Requires admin, admin, or staff role.
 */

import { hasAdmissionPaymentOrFunding } from '@/lib/learner/approved-paid-admission.mjs';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { safeError, safeInternalError } from '@/lib/api/safe-error';
import { sendEmail } from '@/lib/email';
import { logger } from '@/lib/logger';
import { logAdminAudit, AdminAction } from '@/lib/admin/audit-log';
import { resolveCourseIdFromDb } from '@/lib/course-builder/program-resolver';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { requirementGatesProgression } from '@/lib/apprenticeship/document-checklist';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const rateLimited = await applyRateLimit(request, 'strict');
  if (rateLimited) return rateLimited;

  // Auth — admin/admin/staff only
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    return safeError('Sign-in verification is temporarily unavailable', 503);
  }
  const user = verifiedSession.user;
  const authError = verifiedSession.error;
  if (authError || !user) return safeError('Unauthorized', 401);

  const db = await requireAdminClient();
  const { data: adminProfile } = await db
    .from('profiles')
    .select('role, full_name')
    .eq('id', user.id)
    .maybeSingle();

  if (!adminProfile || !['admin', 'super_admin'].includes(adminProfile.role)) {
    return safeError('Forbidden', 403);
  }

  const { id: enrollmentId } = await params;
  const now = new Date().toISOString();

  // Fetch enrollment + student profile
  const { data: enrollment, error: fetchError } = await db
    .from('program_enrollments')
    .select('id, user_id, program_id, program_slug, full_name, email, access_granted_at, access_status, payment_status, funding_source, funding_verified, eligibility_status, revoked_at, cancelled_at, suspended_at, refunded_at')
    .eq('id', enrollmentId)
    .maybeSingle();

  if (fetchError || !enrollment) return safeError('Enrollment not found', 404);
  // Re-grant is allowed when access was recorded but never became active
  // (access_status null): the old guard 409'd those rows, so they could
  // never be repaired through this route.
  if (enrollment.access_granted_at && ['active', 'granted'].includes(String(enrollment.access_status ?? '').toLowerCase())) return safeError('Access already granted', 409);
  if (enrollment.revoked_at || enrollment.cancelled_at || enrollment.suspended_at || enrollment.refunded_at) {
    return safeError('Enrollment is not eligible for activation', 409);
  }
  if (!hasAdmissionPaymentOrFunding(enrollment)) {
    return safeError('Verified payment or confirmed state funding is required before approval', 409);
  }

  // Fail closed: OCR submission is not verification. Every applicable
  // enrollment requirement must be verified or explicitly not applicable —
  // EXCEPT the photo ID / selfie item: owner policy (Dec 7, 2026) keeps it
  // tracked for staff follow-up but it never blocks course access.
  const { data: requirements, error: requirementsError } = await db
    .from('enrollment_requirements')
    .select('id,status,requirement_type')
    .eq('enrollment_id', enrollmentId);
  if (requirementsError) return safeInternalError(requirementsError, 'Cannot verify enrollment requirements');
  if (!requirements?.length) return safeError('Enrollment requirements have not been configured', 409);
  const outstanding = requirements.filter((r) => requirementGatesProgression(r) && !['verified', 'not_applicable'].includes(r.status));
  if (outstanding.length) return NextResponse.json({ error: 'Document and enrollment requirements need verification before course access', outstanding_requirements: outstanding.length }, { status: 409 });

  // Resolve course_id for programs that have a canonical LMS course.
  // Without this, the learner dashboard routes to the marketing page instead of the LMS.
  // Resolve from program_courses (real data): the old static fallback
  // pointed at a barber course id that does not exist in the courses
  // table, so the update below failed its FK check for every barber
  // learner. A null result simply leaves course_id unset.
  const resolvedCourseId = enrollment.program_slug
    ? await resolveCourseIdFromDb(db, enrollment.program_slug)
    : null;

  // Grant access — move to active and record who granted it and when
  const { error: updateError } = await db
    .from('program_enrollments')
    .update({
      status: 'active',
      enrollment_state: 'active',
      access_status: 'active',
      approved_at: now,
      approved_by: user.id,
      access_granted_at: now,
      updated_at: now,
      ...(resolvedCourseId ? { course_id: resolvedCourseId } : {}),
    })
    .eq('id', enrollmentId);

  if (updateError) return safeInternalError(updateError, 'Failed to grant access');

  // Fetch program name
  let programName = enrollment.program_slug?.replace(/-/g, ' ') || 'your program';
  if (enrollment.program_id) {
    const { data: ap } = await db
      .from('apprenticeship_programs')
      .select('name')
      .eq('id', enrollment.program_id)
      .maybeSingle();
    if (ap?.name) programName = ap.name;
  }

  // Fetch student email from profiles if not on enrollment
  let studentEmail = enrollment.email;
  let studentName = enrollment.full_name || 'Student';
  if (!studentEmail && enrollment.user_id) {
    const { data: studentProfile } = await db
      .from('profiles')
      .select('email, full_name, first_name')
      .eq('id', enrollment.user_id)
      .maybeSingle();
    studentEmail = studentProfile?.email;
    studentName = studentProfile?.full_name || studentProfile?.first_name || studentName;
  }

  const firstName = studentName.split(' ')[0];
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
  const logoUrl = `${siteUrl}/images/Elevate_for_Humanity_logo_81bf0fab.jpg`;

  // Send access-granted email to student
  if (studentEmail) {
    sendEmail({
      to: studentEmail,
      subject: `Your access to ${programName} is now active — ${PLATFORM_DEFAULTS.orgName}`,
      html: `
        <div style="max-width:600px;margin:0 auto;font-family:Georgia,serif;color:#1a1a1a;background:#ffffff">
          <div style="text-align:center;padding:32px 24px 24px">
            <img src="${logoUrl}" alt="${PLATFORM_DEFAULTS.orgName}" width="160" style="max-width:160px;height:auto" />
          </div>
          <div style="padding:0 32px 32px">
            <h2 style="font-weight:normal;font-size:22px;margin:0 0 20px">Hi ${firstName}, your access is ready!</h2>
            <p style="font-size:15px;line-height:1.7;margin:0 0 16px">
              Your application for <strong>${programName}</strong> has been approved and your course access is now active.
            </p>
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:20px;margin:24px 0">
              <p style="margin:0;font-size:15px;font-weight:bold;color:#15803d">✅ Access granted — you can start your courses now</p>
            </div>
            <div style="text-align:center;margin:28px 0">
              <a href="${siteUrl}/learner/dashboard"
                 style="display:inline-block;padding:14px 40px;background:#1a1a1a;color:#ffffff;text-decoration:none;border-radius:6px;font-family:Arial,sans-serif;font-weight:bold;font-size:15px">
                Go to My Dashboard
              </a>
            </div>
            <p style="font-size:14px;color:#555;line-height:1.7">
              Questions? Call <a href="tel:${PLATFORM_DEFAULTS.supportPhone}" style="color:#1a1a1a">${PLATFORM_DEFAULTS.supportPhone}</a> or email
              <a href="mailto:info@${PLATFORM_DEFAULTS.canonicalDomain}" style="color:#1a1a1a">info@${PLATFORM_DEFAULTS.canonicalDomain}</a>
            </p>
          </div>
        </div>`,
    }).catch((e) => logger.warn('[grant-access] Email failed', e));
  }

  logger.info('[grant-access] Access granted', {
    enrollmentId,
    grantedBy: user.id,
    studentEmail,
    programName,
  });

  await logAdminAudit({
    action: AdminAction.ENROLLMENT_ACCESS_GRANTED,
    actorId: user.id,
    entityType: 'program_enrollments',
    entityId: enrollmentId,
    metadata: { program_name: programName, student_email: studentEmail, granted_at: now },
    req: request,
  }).catch((e) => logger.warn('[grant-access] Audit log failed', e));

  return NextResponse.json({ ok: true, access_granted_at: now });
}
