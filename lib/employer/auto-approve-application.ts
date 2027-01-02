import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

/**
 * Employer application auto-approval (owner ruling, Dec 30, 2026):
 * "We don't want it where it has to be approved by admin. It needs to be
 * automatically approved and the admin doesn't have to approve that."
 *
 * This wires together machinery that already existed but was never
 * connected for the employer flow:
 *  - the intake promotion trigger already creates the employer_applications
 *    row synchronously (promote_public_application_intake_v1);
 *  - the deterministic-id employers upsert is the one the admin
 *    beginEmployerOnboarding action used — same record shape, but created
 *    here, at submission, already approved;
 *  - portal account preparation mirrors the admin prepareEmployerAccount
 *    action (auth user + profile + guarded owner link) and the host-shop
 *    submission flow's createUser pattern — it runs automatically instead
 *    of waiting for an admin to press the button;
 *  - activation itself is the existing tryAutoActivate machinery, which
 *    fires from the document upload route once onboarding completes. It
 *    was unreachable before because nothing ever set employers.approved.
 *
 * Admin keeps full visibility (the application, the employer record, the
 * audit row, and a review_queue exception item if the account link ever
 * needs a human) but is never a step the employer waits on.
 */

export interface EmployerAutoApprovalResult {
  employerId: string;
  approved: boolean;
  userId: string | null;
  /** Set-password / sign-in link for a newly created portal account. */
  accessLink: string | null;
  /** Non-blocking staff exception (e.g. the contact email already owns an
   *  unrelated account). Approval stands; a human resolves the link. */
  exception: string | null;
}

const PORTAL_SETUP_URL = 'https://app.elevateforhumanity.org/employer/setup';
const RESERVED_EMAIL = /@example\.(com|org|net)$/i;

async function recordException(
  db: SupabaseClient<any>,
  employerId: string,
  applicationId: string,
  reason: string,
): Promise<void> {
  try {
    await db.from('review_queue').insert({
      queue_type: 'employer_account_link',
      subject_type: 'employer',
      subject_id: employerId,
      reasons: [reason],
      entity_type: 'employer_applications',
      entity_id: applicationId,
      review_type: 'employer_account_link',
      priority: 5,
      status: 'open',
      failed_rules: reason,
      system_recommendation: 'staff_exception_review',
      context: {
        employer_id: employerId,
        application_id: applicationId,
        note: 'Application auto-approved; only the portal account link needs staff review. Nothing else is blocked.',
      },
      created_at: new Date().toISOString(),
    });
  } catch {
    // Exception recording is best-effort; approval never depends on it.
  }
}

export async function autoApproveEmployerApplication(
  db: SupabaseClient<any>,
  applicationId: string,
): Promise<EmployerAutoApprovalResult> {
  const { data: app, error: appError } = await db
    .from('employer_applications')
    .select('id, company_name, contact_name, email, phone, status, data')
    .eq('id', applicationId)
    .single();
  if (appError || !app) throw new Error('Employer application not found for auto-approval.');
  if (!app.company_name || !app.email) {
    throw new Error('Employer application is missing company name or email.');
  }

  const nowIso = new Date().toISOString();
  const email = String(app.email).trim().toLowerCase();

  // 1. Create the employer record with the same deterministic-id upsert the
  //    admin action used (id = application id, retries safe, an existing
  //    record is never overwritten) — but approved on arrival.
  const { error: createError } = await db.from('employers').upsert(
    {
      id: applicationId,
      name: app.company_name,
      business_name: app.company_name,
      company_name: app.company_name,
      contact_name: app.contact_name,
      email,
      contact_email: email,
      phone: app.phone,
      contact_phone: app.phone,
      industry: app.data?.industry || null,
      status: 'approved',
      approved: true,
      verified_at: nowIso,
      notes: `Auto-approved on submission from employer application ${applicationId} (owner ruling, Dec 30, 2026: employer applications are approved automatically; no admin review step).`,
    },
    { onConflict: 'id', ignoreDuplicates: true },
  );
  if (createError) throw new Error('Unable to create approved employer record.');

  const { data: employer, error: employerError } = await db
    .from('employers')
    .select('id, owner_user_id, approved')
    .eq('id', applicationId)
    .single();
  if (employerError || !employer) throw new Error('Employer record could not be read back.');

  // 2. Mark the application approved. Guarded to the live statuses so a
  //    record an admin already dispositioned is never rewritten.
  if (['pending', 'in_review'].includes(app.status)) {
    const { error: updateError } = await db
      .from('employer_applications')
      .update({
        status: 'approved',
        state: 'approved',
        state_updated_at: nowIso,
        updated_at: nowIso,
        data: {
          ...(app.data || {}),
          employer_id: applicationId,
          auto_approved: true,
          approved_at: nowIso,
        },
      })
      .eq('id', applicationId)
      .eq('status', app.status);
    if (updateError) throw new Error('Employer record saved, but application approval requires retry.');
  }

  // 3. Provision the portal account automatically — the same preparation
  //    the admin setup action performed by hand (auth identity, profile,
  //    guarded owner link), minus the admin.
  let userId: string | null = employer.owner_user_id ?? null;
  let accessLink: string | null = null;
  let exception: string | null = null;

  if (RESERVED_EMAIL.test(email)) {
    exception = 'reserved_email_domain';
  } else if (!userId) {
    try {
      const lookup = await db.rpc('get_user_id_by_email', { user_email: email });
      const existingId: string | null = lookup.data?.[0]?.id ?? null;

      if (existingId) {
        // An account already owns this email. Link it only when it was
        // created for this employer; never repurpose an unrelated account
        // (the prepareEmployerAccount rule). Anything else is a staff
        // exception — approval stands either way.
        const account = await db.auth.admin.getUserById(existingId);
        const existing = account.data?.user ?? null;
        if (
          existing &&
          existing.email?.toLowerCase() === email &&
          existing.app_metadata?.employer_id === applicationId
        ) {
          userId = existingId;
        } else {
          exception = 'existing_account_requires_review';
        }
      } else {
        const tempPassword = `${crypto.randomUUID().replace(/-/g, '')}Aa1!`;
        const created = await db.auth.admin.createUser({
          email,
          password: tempPassword,
          email_confirm: true,
          app_metadata: { role: 'employer', employer_id: applicationId },
          user_metadata: {
            full_name: app.contact_name || '',
            company_name: app.company_name || '',
          },
        });
        if (created.error || !created.data.user) {
          throw new Error(created.error?.message || 'Portal account creation returned no user.');
        }
        userId = created.data.user.id;

        const { error: profileError } = await db.from('profiles').upsert(
          {
            id: userId,
            email,
            full_name: app.contact_name || '',
            company_name: app.company_name || '',
            role: 'employer',
            verified: false,
          },
          { onConflict: 'id' },
        );
        if (profileError) throw new Error('Employer profile could not be prepared.');

        // Set-password link for the welcome email (recovery link lands the
        // employer in the portal setup after they choose a password).
        try {
          const link = await db.auth.admin.generateLink({
            type: 'recovery',
            email,
            options: { redirectTo: PORTAL_SETUP_URL },
          });
          accessLink = link.data?.properties?.action_link ?? null;
        } catch {
          // The account exists either way; the employer can use the
          // portal's own forgot-password path. Never fail approval here.
          accessLink = null;
        }
      }

      if (userId && !exception) {
        const { data: linked, error: linkError } = await db
          .from('employers')
          .update({ owner_user_id: userId, updated_at: nowIso })
          .eq('id', applicationId)
          .is('owner_user_id', null)
          .select('id')
          .maybeSingle();
        if (linkError || !linked) {
          // Someone else linked first, or the row changed under us. Only a
          // link to a DIFFERENT user is an exception; same user is done.
          const { data: current } = await db
            .from('employers')
            .select('owner_user_id')
            .eq('id', applicationId)
            .maybeSingle();
          if (current?.owner_user_id !== userId) {
            exception = 'employer_ownership_changed';
            userId = current?.owner_user_id ?? null;
          }
        }
      }
    } catch (err) {
      exception = 'account_provisioning_failed';
      logger.error('[employer/auto-approve] account provisioning failed', err instanceof Error ? err : undefined, {
        applicationId,
      });
    }
  }

  if (exception) {
    await recordException(db, applicationId, applicationId, exception);
  }

  // 4. Audit record (best-effort, same shape the partner auto-approval
  //    machinery writes).
  try {
    await db.from('audit_logs').insert({
      actor_id: null,
      event_type: 'employer_auto_approved',
      resource_type: 'employer_applications',
      resource_id: applicationId,
      metadata: {
        employer_id: applicationId,
        approval_method: 'auto_on_submission',
        account_linked: Boolean(userId),
        exception,
      },
    });
  } catch {
    // Non-fatal.
  }

  logger.info('[employer/auto-approve] application auto-approved', {
    applicationId,
    accountLinked: Boolean(userId),
    exception,
  });

  return {
    employerId: applicationId,
    approved: employer.approved === true,
    userId,
    accessLink,
    exception,
  };
}
