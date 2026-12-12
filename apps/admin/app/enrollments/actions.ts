'use server';

import { hasAdmissionPaymentOrFunding } from '@/lib/learner/approved-paid-admission.mjs';
import { createClient } from '@/lib/supabase/server';
import { requireAdminClient } from '@/lib/supabase/admin';
import { writeAdminAuditEvent } from '@/lib/audit';
import { sendInternalEmail } from '@/lib/email/send-internal';
import { logger } from '@/lib/logger';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { requirementGatesProgression } from '@/lib/apprenticeship/document-checklist';
import { ensureApplicationEnrollmentLink } from '@/lib/enrollment/application-enrollment-link';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

// ── Auth guard ────────────────────────────────────────────────────────────────
async function requireAdminAction() {
  const supabase = await createClient();
  const verifiedSession = await getVerifiedUser(supabase);
  if (verifiedSession.status === 'verification_unavailable') {
    throw new Error('AUTH_VERIFICATION_UNAVAILABLE');
  }
  const user = verifiedSession.user;
  if (!user) throw new Error('Unauthorized');
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  if (!profile || !['admin', 'staff'].includes(profile.role)) {
    throw new Error('Forbidden');
  }
  return { user, supabase };
}

// ── Update enrollment ─────────────────────────────────────────────────────────
export async function updateEnrollment(
  enrollmentId: string,
  fields: {
    status?: string;
    progress?: number;
    at_risk?: boolean;
    completed_at?: string | null;
  },
) {
  const { user, supabase } = await requireAdminAction();
  const db = await requireAdminClient();

  if (
    fields.status &&
    ['active', 'enrolled', 'in_progress'].includes(
      fields.status.toLowerCase()
    )
  ) {
    throw new Error(
      'Enrollment activation requires verified approval'
    );
  }

  const { error } = await db
    .from('program_enrollments')
    .update({
      ...fields,
      updated_at: new Date().toISOString(),
    })
    .eq('id', enrollmentId);
  if (error) {
    logger.error('updateEnrollment', undefined, { reason: error?.message });
    throw new Error('Failed to update enrollment');
  }
  await writeAdminAuditEvent(supabase, {
    action: 'enrollment_updated',
    target_type: 'enrollment',
    target_id: enrollmentId,
    metadata: fields,
  });
}

// ── Create enrollment ─────────────────────────────────────────────────────────
export async function createEnrollment(data: {
  user_id: string;
  course_id: string;
  program_id?: string | null;
  cohort_id?: string | null;
  status?: string;
  progress?: number;
}) {
  const { user, supabase } = await requireAdminAction();
  const db = await requireAdminClient();
  const { data: course, error: courseError } = await db
    .from('courses')
    .select('id,program_id,slug')
    .eq('id', data.course_id)
    .maybeSingle();
  if (courseError || !course) throw new Error('Course configuration could not be resolved');
  const programId = data.program_id ?? course.program_id;
  if (!programId) throw new Error('Course is not connected to a program');

  const { data: existing } = await db
    .from('program_enrollments')
    .select('id')
    .eq('user_id', data.user_id)
    .eq('course_id', data.course_id)
    .maybeSingle();
  if (existing) throw new Error('User is already enrolled in this course');
  const now = new Date().toISOString();
  const { data: enrollment, error } = await db
    .from('program_enrollments')
    .insert({
      user_id: data.user_id,
      student_id: data.user_id,
      course_id: data.course_id,
      program_id: programId,
      program_slug: course.slug ?? null,
      cohort_id: data.cohort_id ?? null,
      status: 'pending',
      enrollment_state: 'pending',
      progress: data.progress ?? 0,
      progress_percent: data.progress ?? 0,
      lms_enrolled: false,
      access_granted_at: null,
      enrolled_at: now,
      created_at: now,
      updated_at: now,
    })
    .select('id')
    .single();
  if (error) {
    logger.error('createEnrollment', undefined, { reason: error?.message });
    throw new Error('Failed to create enrollment');
  }
  await writeAdminAuditEvent(supabase, {
    action: 'enrollment_created',
    target_type: 'enrollment',
    target_id: enrollment.id,
    metadata: { user_id: data.user_id, course_id: data.course_id },
  });
  // Link the student's application for this program to the new enrollment.
  // Agreement recording and other downstream flows resolve the application
  // through applications.enrollment_id and fail when it is left NULL.
  // Best-effort: the resolver reports instead of throwing.
  await ensureApplicationEnrollmentLink(db, {
    userId: data.user_id,
    enrollmentId: enrollment.id,
    programId,
  });
  return enrollment;
}

// ── Delete enrollment ─────────────────────────────────────────────────────────
export async function deleteEnrollment(enrollmentId: string, userId: string, courseId: string) {
  const { user, supabase } = await requireAdminAction();
  const db = await requireAdminClient();
  await db.from('lesson_progress').delete().eq('user_id', userId).eq('course_id', courseId);
  await db.from('lms_progress').delete().eq('user_id', userId).eq('course_id', courseId);
  const { error } = await db.from('program_enrollments').delete().eq('id', enrollmentId);
  if (error) {
    logger.error('deleteEnrollment', undefined, { reason: error?.message });
    throw new Error('Failed to delete enrollment');
  }
  await writeAdminAuditEvent(supabase, {
    action: 'enrollment_deleted',
    target_type: 'enrollment',
    target_id: enrollmentId,
    metadata: { user_id: userId, course_id: courseId },
  });
}

// ── Toggle at-risk ────────────────────────────────────────────────────────────
export async function toggleAtRisk(enrollmentId: string, currentValue: boolean) {
  const { user, supabase } = await requireAdminAction();
  const db = await requireAdminClient();
  const { error } = await db
    .from('program_enrollments')
    .update({ at_risk: !currentValue, updated_at: new Date().toISOString() })
    .eq('id', enrollmentId);
  if (error) throw new Error('Failed to update at-risk flag');
  await writeAdminAuditEvent(supabase, {
    action: 'enrollment_at_risk_toggled',
    target_type: 'enrollment',
    target_id: enrollmentId,
    metadata: { at_risk: !currentValue },
  });
}

// ── Mark complete ─────────────────────────────────────────────────────────────
export async function markEnrollmentComplete(enrollmentId: string) {
  const { user, supabase } = await requireAdminAction();
  const db = await requireAdminClient();
  const now = new Date().toISOString();
  const { error } = await db
    .from('program_enrollments')
    .update({
      status: 'completed',
      enrollment_state: 'completed',
      progress: 100,
      completed_at: now,
      updated_at: now,
    })
    .eq('id', enrollmentId);
  if (error) throw new Error('Failed to mark enrollment complete');
  await writeAdminAuditEvent(supabase, {
    action: 'enrollment_marked_complete',
    target_type: 'enrollment',
    target_id: enrollmentId,
  });
}

// ── Approve enrollment ────────────────────────────────────────────────────────
export async function approveEnrollment(enrollmentId: string, userId: string) {
  const { user, supabase } = await requireAdminAction();
  const db = await requireAdminClient();
  const { data: requirements, error: requirementsError } =
    await db
      .from('enrollment_requirements')
      .select('id,status,requirement_type')
      .eq('enrollment_id', enrollmentId);

  // Owner policy (Dec 7, 2026): the photo ID / selfie requirement stays
  // tracked for staff follow-up but never blocks approval — only
  // non-photo requirements must be verified first.
  if (
    requirementsError ||
    !requirements?.length ||
    requirements.some(
      (r) =>
        requirementGatesProgression(r) &&
        r.status !== 'verified' &&
        r.status !== 'not_applicable'
    )
  ) {
    throw new Error(
      'All enrollment requirements must be verified before approval'
    );
  }

  const { data: enrollment, error: enrollmentError } =
    await db
      .from('program_enrollments')
      .select(
        'id,user_id,student_id,payment_status,funding_source,funding_verified,eligibility_status,revoked_at,cancelled_at,suspended_at,refunded_at'
      )
      .eq('id', enrollmentId)
      .maybeSingle();

  // program_enrollments.eligibility_status is never populated (the
  // eligibility review writes 'eligible' to the applications table, not
  // here), so a missing value must not block approval; only an explicitly
  // recorded non-'eligible' value does.
  if (
    enrollmentError ||
    !enrollment ||
    ![enrollment.user_id, enrollment.student_id].includes(userId) ||
    enrollment.revoked_at ||
    enrollment.cancelled_at ||
    enrollment.suspended_at ||
    enrollment.refunded_at ||
    (enrollment.eligibility_status &&
      enrollment.eligibility_status !== 'eligible') ||
    !hasAdmissionPaymentOrFunding(enrollment)
  ) {
    throw new Error(
      'Enrollment funding, eligibility, or authorization check failed'
    );
  }

  const now = new Date().toISOString();
  const { error } = await db
    .from('program_enrollments')
    .update({
      status: 'active',
      enrollment_state: 'active',
      access_status: 'active',
      approved_at: now,
      approved_by: user.id,
      access_granted_at: now,
      updated_at: now,
    })
    .eq('id', enrollmentId);
  if (error) throw new Error('Failed to approve enrollment');
  await db.from('profiles').update({ enrollment_status: 'active' }).eq('id', userId);
  await writeAdminAuditEvent(supabase, {
    action: 'enrollment_approved',
    target_type: 'enrollment',
    target_id: enrollmentId,
    metadata: { approved_by: user.id, user_id: userId },
  });
}

// ── Send approval email ───────────────────────────────────────────────────────
export async function sendEnrollmentApprovalEmail(payload: {
  to: string;
  studentName: string;
  courseName: string;
  startDate?: string;
}) {
  const { to, studentName, courseName, startDate } = payload;
  await sendInternalEmail({
    to,
    subject: `Your enrollment in ${courseName} has been approved`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
        <h2 style="color:#1E3A5F">Enrollment Approved</h2>
        <p>Hi ${studentName},</p>
        <p>Your enrollment in <strong>${courseName}</strong> has been approved.${startDate ? ` Your program begins on <strong>${startDate}</strong>.` : ''}</p>
        <p>Log in to your learner dashboard to get started.</p>
        <p style="margin-top:24px"><a href="${process.env.NEXT_PUBLIC_SITE_URL ?? ''}/learner/dashboard"
          style="background:#1E3A5F;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold">
          Go to Dashboard
        </a></p>
        <p style="color:#64748b;font-size:12px;margin-top:24px">${PLATFORM_DEFAULTS.orgName} · Indianapolis, IN</p>
      </div>`,
  });
}
