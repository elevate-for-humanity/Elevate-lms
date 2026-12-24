/**
 * Single approval pipeline. Every approval in the system calls this function.
 * No other code should create enrollments or change application status.
 *
 * Steps:
 * 1. Find or create auth user + profile
 * 2. Create canonical program_enrollments, routing state funding to verification
 * 3. Verify the database enrollment trigger provisioned all active LMS courses
 * 4. Update application status to 'approved'
 * 5. Update profile enrollment_status to 'active'
 */

import { randomBytes } from 'crypto';
import { logger } from '@/lib/logger';
import type { SupabaseClient } from '@/lib/supabase';
import { attachPartnerRouting } from '@/lib/enrollment/partner-routing';
import { cachePortalTypeForEnrollment } from '@/lib/portal/router';
import { ensureDigitalBinder } from '@/lib/enrollment/ensure-digital-binder';
import { primaryProfileTenant } from '@/lib/enrollment/primary-tenant';
import { generateEnrollmentPasswordSetupLink } from '@/lib/enrollment/account-links';
import { isStateFunded } from '@/lib/learner/approved-paid-admission.mjs';
import { assembleApplicationIdentity } from '@/lib/identity/application-identity';
import { createApplicationPaymentLink, findPaidApplicationInvoice, isFundedFundingType, type ApplicationProgramRow } from '@/lib/enrollment/application-payment';

export interface ApproveApplicationInput {
  applicationId: string;
  programId?: string | null;
  fundingType?: string | null;
  role?: string;
  bypassPaymentGate?: boolean;
}

export interface ApproveApplicationResult {
  success: boolean;
  userId?: string;
  enrollmentId?: string | null;
  passwordSetupLink?: string | null;
  tempPassword?: string | null;
  error?: string;
  /** Set when a self-pay applicant still owes the initial program payment:
   *  a QuickBooks payment link was created for them to pay. */
  paymentRequired?: boolean;
  paymentLink?: string | null;
  paymentProvider?: string | null;
  paymentInvoiceId?: string | null;
}

const APPROVABLE_APPLICATION_STATUSES = new Set([
  'under_review',
  'pending_admin_review',
  'submitted',
  'funding_review',
  'pending_workone',
  'in_review',
  'ready_to_enroll',
  'enrolled',
]);

export async function approveApplication(
  db: SupabaseClient,
  input: ApproveApplicationInput,
): Promise<ApproveApplicationResult> {
  const { applicationId, programId, role: assignedRole = 'student' } = input;
  let fundingType = input.fundingType;

  const { data: app, error: appError } = await db
    .from('applications')
    .select('*')
    .eq('id', applicationId)
    .maybeSingle();

  if (appError || !app) return { success: false, error: 'Application not found' };
  // Reconcile previously approved applications rather than returning before LMS provisioning.
  // Re-running approval must be safe when an earlier attempt partially completed.

  if (app.status !== 'approved' && !APPROVABLE_APPLICATION_STATUSES.has(app.status)) {
    return {
      success: false,
      error: `Application must be under review before approval (current status: ${app.status})`,
    };
  }


  // Payment gate (owner rule: billing is QuickBooks + PayPal ONLY — there is
  // no retired-provider rail and no live checkout creates a legacy session, so
  // payment evidence is a paid billing_invoices row on those rails, never a
  // legacy session). Funded paths (WIOA / WorkOne / WRG / agency / employer / grant)
  // skip the gate entirely and are never sent a deposit demand.
  const repairSource = (input as any).source;
  const isRepair = repairSource === 'billing_repair' || repairSource === 'stripe_repair';
  const appFundingType = app.funding_type || app.funding_source || '';
  const isFundedPath = isFundedFundingType(appFundingType);
  const skipGate = isRepair || input.bypassPaymentGate === true || isFundedPath;

  if (!skipGate) {
    const hasFundingVerified = app.funding_verified === true || app.has_workone_approval === true;
    const hasRecordedPayment =
      app.payment_status === 'paid' &&
      (!app.payment_provider ||
        ['quickbooks', 'paypal'].includes(String(app.payment_provider).toLowerCase()));
    if (!hasFundingVerified && !hasRecordedPayment) {
      const applicantEmail = (app.email || '').trim().toLowerCase();
      const gateProgramId = programId || app.program_id || null;
      let gateProgram: ApplicationProgramRow | null = null;
      if (gateProgramId) {
        const { data: programRow } = await db
          .from('programs')
          .select('id,slug,title,price,tuition,total_cost,is_free,is_apprenticeship')
          .eq('id', gateProgramId)
          .maybeSingle();
        if (programRow?.id && programRow?.slug) gateProgram = programRow as ApplicationProgramRow;
      }

      let paidInvoice = null;
      if (gateProgram && applicantEmail) {
        try {
          paidInvoice = await findPaidApplicationInvoice(db, {
            applicationId,
            email: applicantEmail,
            program: gateProgram,
          });
        } catch (verifyError) {
          logger.error('[approve] QuickBooks/PayPal payment verification failed', verifyError, {
            applicationId,
          });
          return {
            success: false,
            error:
              'PAYMENT_VERIFICATION_UNAVAILABLE: Payment could not be verified on the QuickBooks/PayPal billing records. Try again shortly; no payment link was created.',
          };
        }
      }

      if (!paidInvoice) {
        // No verified payment on file: instead of dead-ending the approval,
        // create the QuickBooks invoice for the initial program payment and
        // hand the caller a working payment link for the applicant. Approval
        // completes once that invoice is paid (the paid invoice is the
        // evidence this gate checks) or funding is verified.
        if (gateProgram && applicantEmail) {
          try {
            const link = await createApplicationPaymentLink(db, {
              applicationId,
              applicantName: `${app.first_name || ''} ${app.last_name || ''}`.trim(),
              email: applicantEmail,
              program: gateProgram,
            });
            if (link) {
              return {
                success: false,
                paymentRequired: true,
                paymentLink: link.paymentUrl,
                paymentProvider: link.provider,
                paymentInvoiceId: link.providerInvoiceId,
                error:
                  'PAYMENT_REQUIRED: No verified QuickBooks/PayPal payment or approved funding on file. A QuickBooks payment link was created for the applicant; approval completes once it is paid.',
              };
            }
            // link === null: the program asks for no initial payment, so
            // there is nothing to gate on — fall through and approve.
          } catch (linkError) {
            logger.error('[approve] QuickBooks payment link creation failed', linkError, {
              applicationId,
            });
            return {
              success: false,
              error:
                'PAYMENT_LINK_UNAVAILABLE: No verified payment on file and a QuickBooks payment link could not be created. Try again shortly.',
            };
          }
        } else {
          return {
            success: false,
            error:
              'PAYMENT_NOT_VERIFIED: No verified QuickBooks/PayPal payment and no verified funding on file. Enrollment requires payment or approved funding before access is granted.',
          };
        }
      }
    }
  }

  const email = (app.email || '').trim().toLowerCase();
  if (!email) return { success: false, error: 'Application has no email' };

  const resolvedProgramId = programId || app.program_id || null;
  if (assignedRole === 'student' && !resolvedProgramId) {
    return { success: false, error: 'Student approval requires a canonical program assignment' };
  }

  let canonicalProgramSlug: string | null = null;
  let profileTenantId: string | null = null;
  if (resolvedProgramId) {
    const { data: programRow, error: programError } = await db
      .from('programs')
      .select('slug,tenant_id')
      .eq('id', resolvedProgramId)
      .maybeSingle();
    if (programError || !programRow?.slug || !programRow?.tenant_id) {
      logger.error(
        '[approve] canonical program ownership resolution failed',
        programError ? new Error(programError.message) : undefined,
        { resolvedProgramId, applicationId },
      );
      return { success: false, error: 'Failed to resolve canonical program ownership' };
    }
    canonicalProgramSlug = programRow.slug;
    profileTenantId = programRow.tenant_id;
  } else if (assignedRole !== 'student') {
    try {
      profileTenantId = await primaryProfileTenant(db);
    } catch (error) {
      logger.error(
        '[approve] primary tenant resolution failed for nonstudent approval',
        error instanceof Error ? error : undefined,
        { applicationId, assignedRole },
      );
      return { success: false, error: 'Failed to resolve authorized tenant assignment' };
    }
  }

  let userId: string | null = null;
  let isNewUser = false;
  let tempPassword: string | null = null;
  let passwordSetupLink: string | null = null;

  const { data: existingProfile } = await db
    .from('profiles')
    .select('id,tenant_id')
    .eq('email', email)
    .maybeSingle();

  if (existingProfile) {
    userId = existingProfile.id;
  } else {
    if (!profileTenantId) {
      return { success: false, error: 'New learner profile requires canonical tenant assignment' };
    }

    const { data: listUsers } = await db.auth.admin.listUsers({ page: 1, perPage: 100 });
    const existingUser = listUsers?.users?.find(
      (u: { email?: string; id: string }) => u.email?.toLowerCase() === email,
    );
    if (existingUser) {
      userId = existingUser.id;
    } else {
      tempPassword = `EFH-${randomBytes(8).toString('hex')}-Temp!`;
      const { data: newUser, error: createError } = await db.auth.admin.createUser({
        email,
        password: tempPassword,
        email_confirm: true,
        app_metadata: {
          tenant_id: profileTenantId,
          role: assignedRole,
        },
        user_metadata: {
          full_name: `${app.first_name || ''} ${app.last_name || ''}`.trim(),
          role: assignedRole,
          must_change_password: true,
        },
      });
      if (createError || !newUser?.user) {
        logger.error('[approve] Failed to create user', createError ?? undefined, { email });
        return { success: false, error: 'Failed to create user account' };
      }
      userId = newUser.user.id;
      isNewUser = true;
      passwordSetupLink = await generateEnrollmentPasswordSetupLink(db, email);
    }

    const { error: profileUpsertError } = await db.from('profiles').upsert(
      {
        id: userId,
        email,
        first_name: app.first_name,
        last_name: app.last_name,
        full_name: `${app.first_name || ''} ${app.last_name || ''}`.trim(),
        phone: app.phone,
        role: assignedRole,
        tenant_id: profileTenantId,
      },
      { onConflict: 'id' },
    );
    if (profileUpsertError) {
      logger.error('[approve] profile upsert failed', new Error(profileUpsertError.message), {
        userId,
        applicationId,
      });
      if (isNewUser && userId) {
        const { error: authCleanupError } = await db.auth.admin.deleteUser(userId);
        if (authCleanupError) {
          logger.warn(
            `[approve] failed to remove Auth user after profile provisioning failure for application ${applicationId}`,
            new Error(authCleanupError.message),
          );
        }
      }
      return { success: false, error: 'Failed to provision learner profile' };
    }
  }

  if (existingProfile && assignedRole !== 'student') {
    const { error: roleUpdateError } = await db
      .from('profiles')
      .update({ role: assignedRole })
      .eq('id', userId);
    if (roleUpdateError) {
      logger.error('[approve] profile role update failed', new Error(roleUpdateError.message), {
        userId,
        assignedRole,
      });
      return { success: false, error: 'Failed to assign learner role' };
    }
  }

  if (!fundingType) fundingType = app.funding_type || app.funding_source || app.requested_funding_source || 'pending';

  let enrollmentId: string | null = null;
  let resolvedProgramSlug = app.program_slug ?? app.pathway_slug ?? null;

  if (assignedRole === 'student') {
    const studentProgramId = resolvedProgramId!;
    const programSlug = canonicalProgramSlug!;
    resolvedProgramSlug = programSlug;
    if (app.program_slug !== programSlug) {
      const { error: slugUpdateError } = await db
        .from('applications')
        .update({ program_slug: programSlug })
        .eq('id', applicationId);
      if (slugUpdateError) {
        logger.error('[approve] failed to persist canonical program slug', new Error(slugUpdateError.message), {
          applicationId,
          programSlug,
        });
        return { success: false, error: 'Failed to persist canonical program assignment' };
      }
    }

    // WorkOne referral confirmation and admission do not prove funding.
    // Route new state-funded enrollments to the separate staff decision.
    // A replay must never reset a verified or suspended enrollment.
    const needsVerification = isStateFunded(fundingType);
    const inserted = await db
      .from('program_enrollments')
      .upsert(
        {
          user_id: userId,
          program_id: studentProgramId,
          program_slug: programSlug,
          email,
          full_name: `${app.first_name || ''} ${app.last_name || ''}`.trim(),
          amount_paid_cents: 0,
          funding_source: fundingType || 'pending',
          status: 'active',
          enrollment_state: needsVerification ? 'pending_funding_verification' : 'active',
          funding_verified: false,
          payout_status: 'pending',
          at_risk: false,
        },
        { onConflict: 'user_id,program_slug', ignoreDuplicates: needsVerification },
      )
      .select('id')
      .maybeSingle();

    const { data: pe, error: peErr } = needsVerification && !inserted.error && !inserted.data
      ? await db.from('program_enrollments').select('id')
          .eq('user_id', userId).eq('program_id', studentProgramId)
          .eq('program_slug', programSlug).eq('funding_source', fundingType)
          .eq('status', 'active').maybeSingle()
      : inserted;
    if (peErr || !pe?.id) {
      logger.error(
        '[approve] canonical program enrollment failed',
        peErr ? new Error(peErr.message) : undefined,
        { userId, studentProgramId, applicationId },
      );
      return { success: false, error: 'Failed to create canonical program enrollment' };
    }
    enrollmentId = pe.id;

    if (userId) await cachePortalTypeForEnrollment(db, userId, studentProgramId);

    // Course enrollment has one write authority: the synchronous database
    // trigger on active program_enrollments. Verify its result instead of
    // duplicating inserts in application code.
    const { data: courses, error: coursesError } = await db
      .from('lms_courses')
      .select('id,status,is_active')
      .eq('program_id', studentProgramId);
    if (coursesError) {
      logger.error('[approve] failed to load program courses', new Error(coursesError.message), {
        studentProgramId,
      });
      return { success: false, error: 'Failed to verify course provisioning' };
    }

    const mappedCourses = courses ?? [];
    const availableCourses = mappedCourses.filter(
      (course: { status?: string | null; is_active?: boolean | null }) =>
        course.status === 'published' && course.is_active === true,
    );
    // Program admission and course-content release are separate workflows.
    // An unpublished curriculum must not block an otherwise authorized
    // program enrollment. The database trigger grants only published courses;
    // additional course access is provisioned when content is released.
    if (mappedCourses.length > 0 && availableCourses.length === 0) {
      logger.info('[approve] program enrollment created; curriculum not yet published', {
        studentProgramId,
        mappedCourseIds: mappedCourses.map((course: { id: string }) => course.id),
      });
    }

    const courseIds = availableCourses.map((course: { id: string }) => course.id);
    // The activation trigger runs only after staff verify state funding.
    if (courseIds.length > 0 && !needsVerification) {
      const { data: provisionedCourses, error: provisionError } = await db
        .from('course_enrollments')
        .select('course_id')
        .eq('student_id', userId)
        .in('course_id', courseIds);
      if (provisionError) {
        logger.error('[approve] failed to verify course enrollments', new Error(provisionError.message), {
          userId,
          studentProgramId,
        });
        return { success: false, error: 'Failed to verify course access' };
      }

      const provisionedIds = new Set(
        (provisionedCourses ?? []).map((row: { course_id: string }) => row.course_id),
      );
      const missingCourseIds = courseIds.filter((courseId: string) => !provisionedIds.has(courseId));
      if (missingCourseIds.length > 0) {
        logger.error('[approve] database course provisioning incomplete', undefined, {
          userId,
          studentProgramId,
          missingCourseIds,
        });
        return { success: false, error: 'Canonical course provisioning did not complete' };
      }
    }

    const { error: profileActivationError } = await db
      .from('profiles')
      .update({ enrollment_status: 'active' })
      .eq('id', userId);
    if (profileActivationError) {
      logger.error('[approve] learner profile activation failed', new Error(profileActivationError.message), {
        userId,
        enrollmentId,
      });
      return { success: false, error: 'Failed to activate learner profile' };
    }
  }

  if (!enrollmentId && userId && resolvedProgramId) {
    // The enrollment may already exist from a path that never linked it
    // back to this application (admin create-enrollment, the enforced or
    // direct enrollment endpoints, manual repair). Resolve it so the
    // approval update below writes applications.enrollment_id whenever an
    // enrollment exists: downstream agreement recording resolves the
    // application through this link and hard-fails when it is NULL.
    const { data: existingEnrollment } = await db
      .from('program_enrollments')
      .select('id')
      .eq('user_id', userId)
      .eq('program_id', resolvedProgramId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingEnrollment?.id) enrollmentId = existingEnrollment.id;
  }
  if (!enrollmentId && assignedRole === 'student') {
    logger.warn('[approve] no enrollment resolved for application; enrollment link left unset', {
      applicationId,
      userId,
    });
  }

  const { error: approvalUpdateError } = await db
    .from('applications')
    .update({
      status: 'approved',
      user_id: userId,
      program_id: resolvedProgramId,
      ...(enrollmentId ? { enrollment_id: enrollmentId } : {}),
      // Admission grants access; eligibility is owned by its separate review.
      // In particular, an audited payment-gate exception is not funding proof.
      updated_at: new Date().toISOString(),
    })
    .eq('id', applicationId);

  if (approvalUpdateError) {
    logger.error('[approve] final application approval update failed', new Error(approvalUpdateError.message), {
      applicationId,
      userId,
      enrollmentId,
    });
    return { success: false, error: 'Failed to finalize application approval' };
  }

  // Identity assembly (owner rule, Dec 7 2026): the application collected the
  // full identity packet, so approval fills the profile's DOB/address from it
  // and auto-approves identity when the packet verifies — no manual review.
  // Best-effort by design; it never fails the approval itself.
  if (userId) {
    await assembleApplicationIdentity(db, { userId, application: app });
  }

  if (userId && enrollmentId) {
    const binderResult = await ensureDigitalBinder({ db, userId, enrollmentId });
    if (binderResult.binderId) {
      logger.info('[approve] Digital binder created', {
        enrollmentId,
        binderId: binderResult.binderId,
      });
    }
  }

  const ATOMIC_SLUGS = new Set(['cna']);
  const routedApplication = {
    ...app,
    user_id: userId,
    ...(resolvedProgramSlug ? { program_slug: resolvedProgramSlug } : {}),
  };
  if (ATOMIC_SLUGS.has(resolvedProgramSlug ?? '')) {
    const { data: atomicResult, error: atomicErr } = await db.rpc(
      'approve_application_and_grant_access_atomic',
      { p_application_id: applicationId, p_actor_user_id: userId },
    );
    if (atomicErr) {
      if (
        atomicErr.message.includes('Could not find the function') ||
        atomicErr.message.includes('schema cache')
      ) {
        logger.warn('[approve] atomic RPC not found — falling back to application-layer path', {
          applicationId,
          slug: resolvedProgramSlug,
        });
        await attachPartnerRouting({ db, application: routedApplication });
      } else {
        throw new Error(`Atomic approval failed (${resolvedProgramSlug}): ${atomicErr.message}`);
      }
    } else if (atomicResult?.status === 'blocked') {
      return { success: false, error: `Approval blocked: ${(atomicResult.blockers as string[]).join(', ')}` };
    }
  } else {
    await attachPartnerRouting({ db, application: routedApplication });
  }

  try {
    const { error } = await db
      .from('follow_up_reminders')
      .update({ status: 'completed' })
      .eq('application_id', applicationId)
      .eq('status', 'pending');
    if (error) throw error;
  } catch (crmErr) {
    logger.warn('[approve] CRM reminder update failed (non-fatal)', crmErr);
  }

  logger.info('[approve] Application approved', {
    applicationId,
    userId,
    programId: resolvedProgramId,
    enrollmentId,
    isNewUser,
  });
  return { success: true, userId: userId!, enrollmentId, passwordSetupLink, tempPassword: null };
}
