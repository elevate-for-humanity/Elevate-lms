import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
import { EMT_INQUIRY_HREF, EMT_INQUIRY_MESSAGE, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import { verifyPaidApplication, activatePaidApplication } from '@/lib/enrollment/paid-application';
import { applicationMatchesProgram, resolveCanonicalSlug } from '@/lib/programs/slug';
import {
  applicationStatusTrackUrl,
  closedApplicationStatusFilter,
  duplicateApplicationMessage,
  findBlockingApplication,
} from '@/lib/applications/duplicate-application';
import { paidInvoiceMatchesProgram, requiresSelfPayProgramPayment } from '@/lib/programs/paid-intake-policy.mjs';
import { getEnchantedHeartsProgram } from '@/lib/partners/enchanted-hearts';
import { isWorkforceFundingValue, workforceSourceOfferedFor } from '@/lib/programs/funding-options';
import { apprenticeshipPaymentError } from '@/lib/programs/apprenticeship-payment-policy';
// PUBLIC ROUTE: public program application submission

// app/api/applications/route.ts
import { NextResponse } from 'next/server';
import { getAdminClient } from '@/lib/supabase/admin';
import { getProgramEnrollmentState } from '@/lib/programs/program-state';
import { isWithdrawnProgram } from '@/lib/programs/withdrawn-programs.mjs';
import { getRedisClient } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { enqueueApplicationSubmission } from '@/lib/admissions/queue-application-submission';
import { isAllowedIntakeEmail } from '@/lib/admissions/fixture-email';
import { sendEmail } from '@/lib/email/sendgrid';
import { shouldSuppressIsolatedQaApprovalNotifications } from '@/lib/enrollment/qa-notification-safety';
import { logCommunication } from '@/lib/admissions/status-emails';
import { provisionAccount } from '@/lib/enrollment/provision-account';
import {
  captureApplicationIdentity,
  TAX_ID_FOLLOW_UP_NEXT_STEP,
  taxIdFollowUpOf,
  withTaxIdFollowUpDeferred,
  withTaxIdFollowUpReceived,
  type ApplicationIdentityPacketInput,
} from '@/lib/identity/application-identity';

import { auditMutation } from '@/lib/api/withAudit';
import { withApiAudit } from '@/lib/audit/withApiAudit';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { adminUrl } from '@/lib/utils/url-factory';
import { siteUrls } from '@/lib/utils/site-urls';
import { organization } from '@/lib/config/organization';
import { normalizeApplicationModalityPreference } from '@/lib/applications/modality-preference';
// approveApplication is called by /api/admin/applications/[id]/approve - not here
export const runtime = 'nodejs';
export const maxDuration = 60;

export const dynamic = 'force-dynamic';


function getAllowedOrigins(): Set<string> {
  const configured = (process.env.APPLICATION_INTAKE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

  const defaults = [
    process.env.NEXT_PUBLIC_SITE_URL,
    PLATFORM_DEFAULTS.siteUrl,
    process.env.NEXT_PUBLIC_ADMIN_URL,
  ].filter(Boolean) as string[];

  return new Set([...configured, ...defaults]);
}

function getRequestOrigin(req: Request): string {
  return req.headers.get('origin') || '';
}

function isAllowedOrigin(origin: string, allowedOrigins: Set<string>): boolean {
  if (!origin) return true;
  return allowedOrigins.has(origin);
}

function corsHeadersForOrigin(origin: string, allowedOrigins: Set<string>) {
  const fallback = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
  const allowOrigin = origin && allowedOrigins.has(origin) ? origin : fallback;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Idempotency-Key',
    Vary: 'Origin',
  } as const;
}

async function verifyTurnstile(token: string, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        secret,
        response: token,
        remoteip: ip,
      }),
    });
    const result = (await response.json()) as { success?: boolean };
    return !!result.success;
  } catch {
    return false;
  }
}

function getClientIp(req: Request): string {
  return (
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-real-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

async function claimIdempotencyKey(
  rawKey: string,
  fingerprint: string,
): Promise<{ duplicate: boolean; samePayload: boolean }> {
  if (!rawKey) return { duplicate: false, samePayload: false };

  const redis = getRedisClient();
  if (!redis) return { duplicate: false, samePayload: false };

  const key = `idempotency:applications:${rawKey}`;
  const ttlSeconds = Number(process.env.APPLICATION_INTAKE_IDEMPOTENCY_TTL_SECONDS || '86400');
  const value = JSON.stringify({ fingerprint, at: new Date().toISOString() });

  try {
    const setResult = await redis.set(key, value, { nx: true, ex: ttlSeconds });
    const claimed =
      setResult === 'OK' || (setResult as unknown) === 1 || (setResult as unknown) === true;
    if (claimed) {
      return { duplicate: false, samePayload: false };
    }

    const existing = await redis.get(key);
    const samePayload =
      typeof existing === 'string' &&
      existing.includes(`"fingerprint":"${fingerprint.replace(/"/g, '\\"')}"`);
    return { duplicate: true, samePayload };
  } catch (error) {
    logger.warn('[api/applications] idempotency check unavailable; continuing', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { duplicate: false, samePayload: false };
  }
}

/**
 * Identity packet submitted with the application (owner rule, Dec 7 2026).
 * The plaintext SSN exists only in this request body: capture hashes it into
 * secure_identity immediately and it is never written to the application row,
 * the profile, notes, or metadata. Capture is opportunistic — surfaces that
 * collect identity (the standard form and the PARIS interview) always send
 * it; lightweight intake widgets that post here without it are unaffected,
 * and their students complete identity at approval/verify-identity instead.
 */
function identityPacketFromBody(body: any): ApplicationIdentityPacketInput {
  const documentIds = Array.isArray(body.identityDocumentIds)
    ? body.identityDocumentIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
    : [];
  return {
    ssn: typeof body.ssn === 'string' && body.ssn.trim() ? body.ssn : null,
    taxIdType: body.taxIdType === 'itin' || body.taxIdType === 'ssn' ? body.taxIdType : null,
    idType: body.idType || null,
    idState: body.idState || null,
    idExpiration: body.idExpiration || null,
    documentIds,
  };
}

/**
 * Tax-ID deferral follow-up (owner rule, Dec 23, 2026). A submission with
 * taxIdType 'later' saves without an SSN/ITIN — the number must never
 * hard-block an application — and staff get the follow-up on the
 * application itself: metadata.tax_id_followup plus the next_step the
 * applications queue works from. A later submission that captures the
 * number resolves the flag in place. Best-effort by design: this
 * bookkeeping must never fail a submission, so every failure only logs.
 */
async function syncTaxIdFollowUp(
  db: Parameters<typeof captureApplicationIdentity>[0],
  applicationId: string,
  input: { deferred: boolean; received: boolean },
): Promise<void> {
  if (!input.deferred && !input.received) return;
  try {
    const { data: row } = await db
      .from('applications')
      .select('metadata, next_step')
      .eq('id', applicationId)
      .maybeSingle();
    if (!row) return;
    const metadata = (row.metadata ?? {}) as Record<string, unknown>;
    if (input.deferred) {
      const patch: Record<string, unknown> = {
        metadata: withTaxIdFollowUpDeferred(metadata, {
          taxIdType: 'deferred',
          source: 'application_submission',
        }),
        updated_at: new Date().toISOString(),
      };
      if (!row.next_step) patch.next_step = TAX_ID_FOLLOW_UP_NEXT_STEP;
      const { error } = await db.from('applications').update(patch).eq('id', applicationId);
      if (error) {
        logger.warn('[api/applications] tax-id follow-up write failed', {
          applicationId,
          error: error.message,
        });
      }
      return;
    }
    const existing = taxIdFollowUpOf(metadata);
    if (!existing || existing.status !== 'pending') return;
    const patch: Record<string, unknown> = {
      metadata: withTaxIdFollowUpReceived(metadata),
      updated_at: new Date().toISOString(),
    };
    if (row.next_step === TAX_ID_FOLLOW_UP_NEXT_STEP) patch.next_step = null;
    const { error } = await db.from('applications').update(patch).eq('id', applicationId);
    if (error) {
      logger.warn('[api/applications] tax-id follow-up resolve failed', {
        applicationId,
        error: error.message,
      });
    }
  } catch (error) {
    logger.warn('[api/applications] tax-id follow-up sync failed (non-fatal)', {
      applicationId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// CORS preflight for cross-origin form submissions
export async function OPTIONS(req: Request) {
  const allowedOrigins = getAllowedOrigins();
  const origin = getRequestOrigin(req);
  if (!isAllowedOrigin(origin, allowedOrigins)) {
    return NextResponse.json({ error: 'Origin not allowed' }, { status: 403 });
  }

  return new NextResponse(null, {
    status: 204,
    headers: corsHeadersForOrigin(origin, allowedOrigins),
  });
}

// Public endpoint - anonymous application submissions
async function _POST(req: Request) {
  try {
    const allowedOrigins = getAllowedOrigins();
    const origin = getRequestOrigin(req);
    if (!isAllowedOrigin(origin, allowedOrigins)) {
      return NextResponse.json(
        { error: 'Origin not allowed' },
        { status: 403, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    // Deliberately NO rate limit on the application flow (owner direction,
    // Dec 14 2026): the shared 'contact' bucket (3 requests/minute per IP)
    // was spent by an applicant's own identity-document uploads, so the
    // final submission itself was rejected with 429 "Too many requests".
    // Do not re-add a per-IP limiter to this flow or its upload endpoints.

    const body = await req.json();

    // Normalize all public application forms at this canonical boundary.
    // Older forms use programInterest/fundingSource while newer program pages
    // use program/programSlug/fundingType.
    body.program = body.program || body.programInterest || body.programSlug || body.program_slug;
    body.programSlug =
      body.programSlug || body.program_slug || body.programInterest || body.program;
    body.fundingType =
      body.fundingType || body.funding_type || body.fundingInterest || body.fundingSource || null;
    body.zip = body.zip || body.zipCode || body.postalCode || '';

    // ── INTENT GATE (owner directive, Dec 24, 2026 — register Section 14) ──
    // This authority is the STUDENT door, and it is the only door that may
    // write type='student'. The record type comes from the confirmed intent
    // only — it is never a silent default. A submission that declares a
    // non-student intent (or carries a business program interest / business
    // source) is rejected here and re-routed to its own door, BEFORE any
    // payment or deposit logic runs: a business is never re-stamped as a
    // student, and never enters the student financial-aid loop. (The six
    // mis-stamped business rows dispositioned Dec 24, 2026 — e.g. Adam
    // Kriech, Kountry Kutz — came through exactly this missing gate.)
    const declaredIntent = String(
      body.applicationType || body.application_type || body.intent || '',
    )
      .trim()
      .toLowerCase();
    const declaredSource = String(body.source || '').trim().toLowerCase();
    const declaredInterest = String(body.programInterest || body.program || '')
      .trim()
      .toLowerCase();
    const intentRedirects: Record<string, string> = {
      employer: '/apply/employer',
      host_shop: '/partners/host-shop/apply',
      host: '/partners/host-shop/apply',
      partner: '/apply/employer',
      program_holder: '/apply/program-holder',
      holder: '/apply/program-holder',
    };
    let rerouteTo: string | null = null;
    if (declaredSource === 'employer-application') rerouteTo = '/apply/employer';
    else if (declaredSource === 'program-holder-application') rerouteTo = '/apply/program-holder';
    else if (declaredInterest === 'employer partnership') rerouteTo = '/apply/employer';
    else if (declaredInterest === 'program holder') rerouteTo = '/apply/program-holder';
    else if (
      declaredIntent &&
      !['student', 'inquiry', 'enrollment', 'learner'].includes(declaredIntent)
    ) {
      rerouteTo = intentRedirects[declaredIntent] || '/apply';
    }
    if (rerouteTo) {
      return NextResponse.json(
        {
          error:
            'This application form is for students. Businesses apply through their own application — nothing was submitted here, and no student record was created.',
          code: 'INTENT_REROUTE',
          redirect: rerouteTo,
        },
        { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }
    // Past the gate, the confirmed intent IS student — the only type this
    // authority may write, and the only intent a deposit may ever attach to.
    const confirmedIntent = 'student' as const;

    const normalizedProgram = String(body.program || '')
      .trim()
      .toLowerCase();
    const normalizedFunding = String(body.fundingType || '')
      .trim()
      .toLowerCase();
    const paymentError = apprenticeshipPaymentError(normalizedProgram, normalizedFunding);
    if (paymentError) {
      return NextResponse.json(
        { error: paymentError },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }
    // Owner rule (2026-11-28): an apprentice who declares workforce funding
    // keeps that funding path. It is never rewritten to self-pay here; the
    // funded branch below routes the application to Admissions review and no
    // deposit is demanded.

    const rawModalityPreference = body.modalityPreference ?? body.modality_preference;
    const modalityPreference = normalizeApplicationModalityPreference(rawModalityPreference);
    if (
      typeof rawModalityPreference === 'string' &&
      rawModalityPreference.trim() !== '' &&
      !modalityPreference
    ) {
      return NextResponse.json(
        { error: 'Invalid modality preference. Choose in-person, virtual, or hybrid.' },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    // Honeypot field for commodity bots.
    if (body.website && String(body.website).trim() !== '') {
      return NextResponse.json(
        { ok: true, accepted: true },
        { status: 202, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    // Same-origin forms are already constrained by the origin allowlist, public
    // contact rate limiter, and honeypot above. Require Turnstile only when a
    // caller actually supplies a token or when the request is cross-origin.
    // This keeps the canonical API compatible with the existing student/CDL
    // forms, which do not render a Turnstile widget.
    const turnstileToken = body.turnstileToken || body.cfTurnstileToken || '';
    const isSameOriginSubmission = !!origin && allowedOrigins.has(origin);
    if (turnstileToken || !isSameOriginSubmission) {
      const clientIp = getClientIp(req);
      const humanVerified = await verifyTurnstile(turnstileToken, clientIp);
      if (!humanVerified) {
        return NextResponse.json(
          { error: 'Bot verification failed' },
          { status: 403, headers: corsHeadersForOrigin(origin, allowedOrigins) },
        );
      }
    }

    // Basic required fields - core fields that all forms must have
    const coreRequired = ['firstName', 'lastName', 'phone', 'email'];

    // Program is required but can come from different field names
    const program = resolveCanonicalSlug(String(body.program || body.programSlug || ''));
    if (isWithdrawnProgram(program) || isWithdrawnProgram(body.program)) {
      const headers = new Headers(corsHeadersForOrigin(origin, allowedOrigins));
      headers.set('Cache-Control', 'no-store');
      return NextResponse.json(
        { error: 'This program is not currently accepting applications.' },
        { status: 410, headers },
      );
    }
    if (isEmtInquiryOnly(program) || isEmtInquiryOnly(body.program)) {
      return NextResponse.json(
        { error: EMT_INQUIRY_MESSAGE, inquiryUrl: EMT_INQUIRY_HREF },
        { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }
    body.program = program;
    body.programSlug = program;
    if (!program) {
      return NextResponse.json(
        { error: 'Missing required field: program' },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    for (const field of coreRequired) {
      if (!body[field] || String(body[field]).trim() === '') {
        return NextResponse.json(
          { error: `Missing required field: ${field}` },
          { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) },
        );
      }
    }

    // Public requests cannot opt out of staff review by claiming fixture data.
    if (!isAllowedIntakeEmail(body.email, req.url)) {
      return NextResponse.json(
        { error: 'Please enter a valid contact email address.' },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    const normalizedPhone = String(body.phone || '').replace(/\D/g, '');
    const idempotencyKey = (req.headers.get('x-idempotency-key') || body.idempotencyKey || '')
      .trim()
      .toLowerCase();
    if (idempotencyKey && idempotencyKey.length < 12) {
      return NextResponse.json(
        { error: 'Invalid idempotency key' },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    const fingerprint = `${String(body.email || '')
      .toLowerCase()
      .trim()}|${program}|${normalizedPhone}`;

    const supabase = await getAdminClient();

    if (!supabase) {
      return NextResponse.json(
        {
          error: `Service temporarily unavailable. Please call ${PLATFORM_DEFAULTS.mainPhone} for immediate assistance.`,
        },
        { status: 503, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    const catalogResult = await supabase.from('programs')
      .select('id,slug,is_apprenticeship,is_free,price,tuition,total_cost')
      .eq('slug', program).maybeSingle();
    if (catalogResult.error)
      return NextResponse.json({ error: 'Program payment details are temporarily unavailable.' },
        { status: 503, headers: corsHeadersForOrigin(origin, allowedOrigins) });
    if (!catalogResult.data)
      return NextResponse.json({ error: 'Program not found.' },
        { status: 404, headers: corsHeadersForOrigin(origin, allowedOrigins) });

    // Reject closed or waitlisted intake before inspecting any payment evidence.
    const enrollmentState = await getProgramEnrollmentState(supabase, program);
    if (enrollmentState === 'waitlist') {
      return NextResponse.json(
        {
          error:
            'This program is currently waitlisted. Join the waitlist to be notified when the next cohort opens.',
          waitlisted: true,
          waitlistUrl: `/programs/${program}`,
        },
        { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }
    if (enrollmentState === 'closed') {
      const headers = new Headers(corsHeadersForOrigin(origin, allowedOrigins));
      headers.set('Cache-Control', 'no-store');
      return NextResponse.json(
        { error: 'This program is not currently accepting applications.' },
        { status: 410, headers },
      );
    }

    const requiresSelfPayPayment = requiresSelfPayProgramPayment(catalogResult.data, body.fundingType, confirmedIntent);
    const requestedFunding = String(body.fundingType || '').trim().toLowerCase();
    const healthcarePartner = getEnchantedHeartsProgram(program);
    if ((requestedFunding === 'agency_funding' && healthcarePartner?.programId !== catalogResult.data.id) ||
        (isWorkforceFundingValue(requestedFunding) && !workforceSourceOfferedFor(program, requestedFunding))) {
      return NextResponse.json({ error: 'Choose an available funding option for this program.' },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) });
    }
    const usesWorkOne = ['wioa', 'wrg', 'workone'].includes(requestedFunding);
    // Employer sponsorship is a funded path for review purposes: the
    // applicant is never deposit-gated, and the application waits in
    // Admissions review until the sponsorship is documented. Activation still
    // requires verified funding evidence or paidEvidence — never this flag.
    const isFunded =
      usesWorkOne ||
      requestedFunding === 'jri' ||
      requestedFunding === 'agency_funding' ||
      requestedFunding === 'employer' ||
      requestedFunding === 'employer_sponsored';
    const billingInvoiceId = String(body.billingInvoiceId || body.billing_invoice_id || '').trim();
    if (isFunded && billingInvoiceId) {
      return NextResponse.json({ error: 'Submit a state-funded application without a self-pay invoice.' },
        { status: 400, headers: corsHeadersForOrigin(origin, allowedOrigins) });
    }
    let verifiedPaidInvoice: any = null;
    if (billingInvoiceId) {
      if (!await verifyPaidApplication(program, billingInvoiceId))
        return NextResponse.json({ error: 'Payment could not be verified for this signed-in applicant.' }, { status: 402 });
      const paidResult = await supabase.from('billing_invoices')
        .select('id,status,total_cents,paid_at,customer_email,fulfillment_type,fulfillment_payload')
        .eq('id', billingInvoiceId).eq('status', 'paid').maybeSingle();
      if (paidResult.error)
        return NextResponse.json({ error: 'Payment verification is temporarily unavailable.' },
          { status: 503, headers: corsHeadersForOrigin(origin, allowedOrigins) });
      if (!paidInvoiceMatchesProgram(paidResult.data, catalogResult.data, body.email))
        return NextResponse.json({ error: 'Payment could not be verified for this applicant and program.' },
          { status: 402, headers: corsHeadersForOrigin(origin, allowedOrigins) });
      verifiedPaidInvoice = paidResult.data;
    }

    const fullEnrollment = body.applicationIntent === 'enrollment';
    const paidEvidence = fullEnrollment && !isFunded ? await verifyPaidApplication(program, billingInvoiceId) : null;
    if (fullEnrollment && catalogResult.data.is_free !== true && !isFunded && !paidEvidence) {
      return NextResponse.json({ error: 'Verified payment is required before submitting the Full Enrollment Application.',
        paymentRequired: true, nextStepUrl: `/enroll/${encodeURIComponent(program)}` }, { status: 402 });
    }
    // Intake submissions are real applications. They persist through the
    // canonical insert below with intake_stage='inquiry' and land on the
    // confirmation page — never on the payment page. (Before 2026-11-28 this
    // branch diverted intake to the CRM leads table via /api/inquiries and
    // redirected the applicant to /enroll/<program>; intake applications
    // silently vanished from public.applications for three weeks. Lightweight
    // "request info" widgets still use /api/inquiries directly.)

    if (fullEnrollment && body.applicationCertification !== true)
      return NextResponse.json({ error: 'Confirm the application certification before submitting.' }, { status: 400 });

    if (fullEnrollment) {
      const requiredDetails = ['dateOfBirth', 'address', 'city', 'state', 'zip'];
      const missing = requiredDetails.find(field => !String(body[field] || '').trim());
      if (missing) return NextResponse.json({ error: `Complete the full enrollment application: ${missing} is required.` }, { status: 400 });
    }

    // Match historical names only when the record has no authoritative program ID.
    const programId = catalogResult.data.id;
    const closedStatuses = closedApplicationStatusFilter();
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [emailMatches, phoneMatches] = await Promise.all([
      supabase.from('applications')
        .select('id, reference_number, status, program_id, program_slug, program_interest, funding_type, payment_status, normalized_phone, phone, metadata')
        .eq('normalized_email', body.email.toLowerCase().trim())
        .or(`program_id.eq.${programId},program_id.is.null`)
        .not('status', 'in', closedStatuses)
        .order('created_at', { ascending: false }),
      normalizedPhone.length >= 10
        ? supabase.from('applications')
            .select('id, reference_number, program_id, program_slug, program_interest')
            .eq('normalized_phone', normalizedPhone)
            .or(`program_id.eq.${programId},program_id.is.null`)
            .not('status', 'in', closedStatuses)
            .neq('source', 'intake-form')
            .gte('created_at', oneDayAgo)
        : null,
    ]);

    const lookupError = emailMatches.error || phoneMatches?.error;
    if (lookupError) {
      logger.warn('[api/applications] existing application lookup failed', { code: lookupError.code });
      return NextResponse.json(
        { error: 'We could not verify existing applications. Please try again.' },
        { status: 503, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    const activeApp = emailMatches.data?.find(application => applicationMatchesProgram(application, programId, program));
    const recentPhoneApp = phoneMatches?.data?.find(application => applicationMatchesProgram(application, programId, program));
    const recentByPhone = Boolean(recentPhoneApp);

    if (activeApp && paidEvidence) {
      const saved = await supabase.from('applications').update({
        first_name: body.firstName, last_name: body.lastName,
        phone: body.phone, address: body.address || null, city: body.city || null,
        state: body.state || null, zip: body.zip || null,
        date_of_birth: body.dateOfBirth || null, funding_type: 'self_pay',
        support_notes: body.supportNeeds || null, modality_preference: modalityPreference,
        transfer_hours_claimed: Math.max(0, parseInt(body.transferHours || '0') || 0),
        metadata: { ...(activeApp.metadata || {}), full_application_submitted_at: new Date().toISOString(),
          has_host_shop: body.hasHostShop || null, host_shop_name: body.hostShopName || null,
          application_certification: body.applicationCertification === true },
        updated_at: new Date().toISOString(),
      }).eq('id', activeApp.id);
      if (saved.error) throw new Error('Full application could not be saved.');
      // Capture the identity packet BEFORE activation so the activation's
      // assembly can auto-approve it in the same run. Capture runs even
      // with an empty packet: staged identity documents uploaded in the
      // earlier application step must link (and, per the arrival rule,
      // approve) at submission instead of waiting for a human approval
      // pass (fix program L-01, Dec 30 2026).
      const identityPacket = identityPacketFromBody(body);
      let identitySsnStored = false;
      {
        const capture = await captureApplicationIdentity(supabase, {
          userId: paidEvidence.user.id,
          applicationId: activeApp.id,
          email: body.email,
          programSlug: program,
          packet: identityPacket,
        });
        identitySsnStored = capture.ssnStored;
      }
      await syncTaxIdFollowUp(supabase, activeApp.id, {
        deferred: body.taxIdType === 'later',
        received: identitySsnStored,
      });
      const dashboardUrl = await activatePaidApplication(paidEvidence, activeApp.id);
      return NextResponse.json({ ok: true, existing: true, id: activeApp.id,
        program, referenceNumber: activeApp.reference_number, applicationStatus: 'enrolled',
        nextStepUrl: dashboardUrl });
    }
    if (activeApp) {
      const contactPhone = (value: unknown) => String(value || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
      if (contactPhone(activeApp.normalized_phone || activeApp.phone) !== contactPhone(normalizedPhone)) {
        return NextResponse.json(
          { error: `An existing application needs contact verification. Please call ${PLATFORM_DEFAULTS.mainPhone} to update it.` },
          { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
        );
      }
      // Phase 3.2 flag 2 (Devin, confirmed live 2026-12-01 with DB proof): a
      // funded FULL application filed after a self-pay intake was silently
      // discarded — this branch returned the old row untouched and routed
      // the applicant to self-pay payment setup. On a full enrollment with
      // a funded path, the new funding wins: the same row is upgraded to a
      // full funded application (never a second row, never payment setup).
      if (fullEnrollment && isFunded) {
        const fundedEligibilityStatus = body.fundingEligibilityStatus || null;
        const fundedWorkOneReferral = String(body.hasWorkOneReferral || '').trim().toLowerCase();
        const fundedWorkOneIntake = String(body.workoneIntakeCompleted || '').trim().toLowerCase();
        const fundedNeedsWorkOne =
          usesWorkOne &&
          (fundedEligibilityStatus === 'needs_appointment' ||
            fundedWorkOneReferral === 'no' ||
            fundedWorkOneIntake === 'not_started');
        const fundedStatus = fundedNeedsWorkOne ? 'pending_workone' : 'pending_admin_review';
        const fundedReference = activeApp.reference_number ?? activeApp.id;
        const savedFunded = await supabase.from('applications').update({
          first_name: body.firstName, last_name: body.lastName,
          phone: body.phone, address: body.address || null, city: body.city || null,
          state: body.state || null, zip: body.zip || null,
          date_of_birth: body.dateOfBirth || null, funding_type: requestedFunding,
          funding_eligibility_status: fundedEligibilityStatus,
          support_notes: body.supportNeeds || null, modality_preference: modalityPreference,
          transfer_hours_claimed: Math.max(0, parseInt(body.transferHours || '0') || 0),
          intake_stage: 'enrollment',
          status: fundedStatus,
          metadata: { ...(activeApp.metadata || {}), full_application_submitted_at: new Date().toISOString(),
            has_host_shop: body.hasHostShop || null, host_shop_name: body.hostShopName || null,
            application_certification: body.applicationCertification === true },
          updated_at: new Date().toISOString(),
        }).eq('id', activeApp.id);
        if (savedFunded.error) throw new Error('Full application could not be saved.');
        await syncTaxIdFollowUp(supabase, activeApp.id, {
          deferred: body.taxIdType === 'later',
          received: false,
        });
        return NextResponse.json(
          {
            ok: true,
            existing: true,
            id: activeApp.id,
            program,
            referenceNumber: fundedReference,
            applicationStatus: fundedStatus,
            nextStepUrl: fundedNeedsWorkOne
              ? `/apply/pending-workone?ref=${encodeURIComponent(fundedReference)}&funding=${encodeURIComponent(requestedFunding || 'workone')}`
              : `/apply/success?ref=${encodeURIComponent(fundedReference)}&program=${encodeURIComponent(program)}`,
          },
          { status: 200, headers: corsHeadersForOrigin(origin, allowedOrigins) },
        );
      }
      return NextResponse.json(
        {
          ok: true,
          existing: true,
          id: activeApp.id,
          program,
          referenceNumber: activeApp.reference_number ?? activeApp.id,
          applicationStatus: activeApp.status,
          nextStepUrl:
            activeApp.status === 'pending_workone' || activeApp.status === 'pending_funding'
              ? `/apply/pending-workone?ref=${encodeURIComponent(activeApp.reference_number ?? activeApp.id)}`
              : String(activeApp.funding_type || '').startsWith('self_pay') &&
                  activeApp.payment_status !== 'paid' &&
                  requiresSelfPayPayment
                ? `/programs/${encodeURIComponent(program)}/payment-setup?ref=${encodeURIComponent(activeApp.reference_number ?? activeApp.id)}`
                : `/apply/track?id=${encodeURIComponent(activeApp.reference_number ?? activeApp.id)}`,
        },
        { status: 200, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    if (recentByPhone) {
      const phoneReference = recentPhoneApp?.reference_number ?? recentPhoneApp?.id ?? null;
      return NextResponse.json(
        {
          error: `An application for this program was already submitted with this phone number in the last 24 hours.${phoneReference ? ` Its reference is ${phoneReference} — you can check its status on the application tracker.` : ''} Please call ${PLATFORM_DEFAULTS.mainPhone} if you need to make changes.`,
          ...(phoneReference
            ? {
                referenceNumber: phoneReference,
                nextStepUrl: `/apply/track?id=${encodeURIComponent(phoneReference)}`,
              }
            : {}),
        },
        { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    // Claim idempotency only after validation and existing-application checks.
    // Claiming earlier made a transient database or dependency failure reserve
    // the browser's key for 24 hours, so every retry was rejected even though
    // no application had been created.
    if (idempotencyKey) {
      const claim = await claimIdempotencyKey(idempotencyKey, fingerprint);
      if (claim.duplicate) {
        return NextResponse.json(
          {
            error: claim.samePayload
              ? 'Duplicate submission detected. Your application is already being processed.'
              : `This form was already submitted from this browser with different details, so the new submission was not saved. If you need to change something on the earlier submission, please call ${PLATFORM_DEFAULTS.mainPhone}.`,
          },
          { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
        );
      }
    }

    // Generate reference number
    const referenceNumber = `EFH-${Date.now().toString(36).toUpperCase()}`;

    // Build notes field with all the extra data
    const notes = [
      `Reference: ${referenceNumber}`,
      body.city ? `City: ${body.city}` : '',
      body.state ? `State: ${body.state}` : '',
      body.address ? `Address: ${body.address}` : '',
      body.zip ? `ZIP: ${body.zip}` : '',
      `Program Interest: ${program}`,
      body.preferredContact ? `Preferred Contact: ${body.preferredContact}` : '',
      body.fundingType ? `Funding Type: ${body.fundingType}` : '',
      body.workoneIntakeCompleted ? `WorkOne Intake Completed: ${body.workoneIntakeCompleted}` : '',
      body.workoneAppointmentDate ? `WorkOne Appointment Date: ${body.workoneAppointmentDate}` : '',
      body.workoneCenter ? `WorkOne Center: ${body.workoneCenter}` : '',
      body.workoneChecklist && Array.isArray(body.workoneChecklist)
        ? `WorkOne Checklist: ${body.workoneChecklist.join(', ')}`
        : '',
      body.source ? `Source: ${body.source}` : '',
      body.hasHostShop ? `Has Host Shop: ${body.hasHostShop}` : '',
      body.hostShopName ? `Host Shop Name: ${body.hostShopName}` : '',
      body.howDidYouHear ? `How Did You Hear: ${body.howDidYouHear}` : '',
      body.hasCaseManager ? `Has Case Manager: ${body.hasCaseManager}` : '',
      body.caseManagerAgency ? `Case Manager Agency: ${body.caseManagerAgency}` : '',
      body.supportNeeds ? `Support Needs: ${body.supportNeeds}` : '',
      // Transfer hours are stored in transfer_hours_claimed column - not duplicated here.
    ]
      .filter(Boolean)
      .join('\n');

    // Insert into applications table
    // Parse claimed transfer hours - stored in structured column, not notes.
    // Does not affect pricing. Progress credit only.
    const transferHoursClaimed = Math.max(
      0,
      parseInt(body.transferHours ?? body.transfer_hours_claimed ?? '0') || 0,
    );

    // Determine application status based on the actual funding/intake state.
    // WIOA / WRG applications remain the same application while WorkOne work is
    // completed; the applicant must never be told to submit a replacement one.
    const fundingType = paidEvidence ? 'self_pay' : requestedFunding || null;
    const eligibilityStatus = body.fundingEligibilityStatus || null;
    const workOneReferral = String(body.hasWorkOneReferral || '')
      .trim()
      .toLowerCase();
    const workOneIntake = String(body.workoneIntakeCompleted || '')
      .trim()
      .toLowerCase();
    const needsWorkOne =
      usesWorkOne &&
      (eligibilityStatus === 'needs_appointment' ||
        workOneReferral === 'no' ||
        workOneIntake === 'not_started');

    let applicationStatus: string;
    if (needsWorkOne) {
      applicationStatus = 'pending_workone';
    } else if (isFunded) {
      applicationStatus = 'pending_admin_review';
    } else {
      applicationStatus = 'submitted';
    }

    // Core insert payload - columns confirmed to exist in all environments
    const corePayload: Record<string, any> = {
      first_name: body.firstName,
      last_name: body.lastName,
      phone: body.phone,
      email: body.email,
      normalized_email: body.email.toLowerCase().trim(),
      normalized_phone: body.phone.replace(/\D/g, ''),
      city: body.city || 'Not provided',
      state: body.state || null,
      address: body.address || null,
      zip: body.zip || '00000',
      program_id: catalogResult.data.id,
      program_interest: program,
      program_slug: body.programSlug || body.program_slug || null,
      support_notes: notes,
      status: applicationStatus,
      source: body.source || 'website',
      contact_preference: body.preferredContact || 'phone',
      transfer_hours_claimed: transferHoursClaimed,
      funding_type: fundingType,
      funding_eligibility_status: eligibilityStatus,
      reference_number: referenceNumber,
      // Type derives from the confirmed intent that passed the intent gate
      // above — never a hardcoded stamp (register Section 14).
      type: confirmedIntent,
      intake_stage: fullEnrollment ? 'enrollment' : 'inquiry',
      metadata: { full_application_submitted_at: fullEnrollment ? new Date().toISOString() : null,
        has_host_shop: body.hasHostShop || null, host_shop_name: body.hostShopName || null,
        // Referral step (Dec 18, 2026): the picked host shop / referring
        // salon or employer from the application. The readable value also
        // lands in support_notes via the How Did You Hear notes line above;
        // the picked shop's record id rides here when one was chosen.
        referral: body.referral || null, referral_shop_id: body.referralShopId || null },
      ...(verifiedPaidInvoice ? { payment_status: 'paid', payment_provider: 'quickbooks',
        payment_amount_cents: verifiedPaidInvoice.total_cents,
        payment_received_at: verifiedPaidInvoice.paid_at } : {}),
      date_of_birth: body.dateOfBirth || null,
      county_of_residence: body.countyOfResidence || null,
      household_income: body.householdIncome ? Number(body.householdIncome) : null,
      family_size: body.familySize ? Number(body.familySize) : null,
      modality_preference: modalityPreference,
    };

    let data: any = null;
    let error: any = null;

    // PostgREST or the database can briefly be unavailable during a deployment
    // or connection-pool rotation. Retry only transport/server failures; never
    // retry validation, constraint, or authorization failures here.
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const result = await supabase.from('applications').insert(corePayload).select().maybeSingle();
      data = result.data;
      error = result.error;
      if (!error || data) break;

      const status = Number((error as any)?.status || (error as any)?.statusCode || 0);
      const message = String((error as any)?.message || '').toLowerCase();
      const transient =
        status === 408 ||
        status === 429 ||
        status >= 500 ||
        message.includes('timeout') ||
        message.includes('timed out') ||
        message.includes('connection') ||
        message.includes('fetch failed') ||
        message.includes('temporarily unavailable');
      if (!transient || attempt === 3) break;

      // A connection can fail after Postgres commits but before PostgREST
      // returns the row. Recover that exact submission before retrying so a
      // transport failure cannot create a duplicate application.
      const recovery = await supabase
        .from('applications')
        .select('*')
        .eq('reference_number', referenceNumber)
        .maybeSingle();
      if (!recovery.error && recovery.data) {
        data = recovery.data;
        error = null;
        break;
      }

      logger.warn('[api/applications] transient insert failure; retrying', {
        attempt,
        status,
        code: (error as any)?.code,
      });
      await new Promise((resolve) => setTimeout(resolve, attempt * 250));
    }

    // Three-tier retry - each tier strips more columns to handle DB environments
    // where migrations haven't been applied yet.
    //
    // Tier 1 (corePayload): all columns including recent migrations
    // Tier 2: strip columns from migrations 20260425–20260621 (funding_eligibility_status,
    //         normalized_email/phone, county_of_residence, household_income, family_size,
    //         modality_preference, transfer_hours_claimed, type)
    // Tier 3 (baseline): only the 15 columns present in the original schema baseline
    //         (20260227000003) - this MUST succeed or the DB is broken
    //
    // Error codes:
    //   42703 = unknown column
    //   23514 = check constraint violation (status values not yet in constraint)
    //   23502 = not-null violation (column exists but has unexpected NOT NULL)

    const isRetryableError = (e: any) =>
      e &&
      (e.code === '42703' ||
        e.code === '23514' ||
        e.code === '23502' ||
        e.message?.includes('column') ||
        e.message?.includes('constraint') ||
        e.message?.includes('check') ||
        e.message?.includes('violates'));

    // Tier 2 - strip columns from post-baseline migrations
    if (isRetryableError(error)) {
      logger.warn('[api/applications] Tier-2 retry - stripping extended columns', {
        code: error.code,
        message: error.message,
      });
      const tier2 = await supabase
        .from('applications')
        .insert({
          ...corePayload,
          // Strip columns added in migrations that may not be live yet.
          // Keep this list in sync with corePayload - any column not in the
          // baseline schema (20260227000003) must be stripped here.
          normalized_email: undefined,
          normalized_phone: undefined,
          county_of_residence: undefined,
          household_income: undefined,
          family_size: undefined,
          modality_preference: undefined,
          transfer_hours_claimed: undefined,
          funding_eligibility_status: undefined,
          funding_type: undefined, // added in 20260425000001
          program_slug: undefined, // added in 20260224000002 (applications table)
          date_of_birth: undefined, // added in 20260304120000
          type: undefined,
          status: 'submitted',
        })
        .select()
        .maybeSingle();
      data = tier2.data;
      error = tier2.error;
    }

    // Tier 3 - absolute baseline: only columns guaranteed in 20260227000003
    if (isRetryableError(error)) {
      logger.warn('[api/applications] Tier-3 retry - baseline columns only', {
        code: error.code,
        message: error.message,
      });
      const tier3 = await supabase
        .from('applications')
        .insert({
          first_name: body.firstName,
          last_name: body.lastName,
          phone: body.phone,
          email: body.email,
          city: body.city || 'Not provided',
          zip: body.zip || '00000',
          program_id: catalogResult.data.id,
          program_interest: program,
          support_notes: notes,
          status: 'submitted',
          source: body.source || 'website',
          contact_preference: body.preferredContact || 'phone',
          reference_number: referenceNumber, // CRITICAL: include ref number so email has it
        })
        .select()
        .maybeSingle();
      data = tier3.data;
      error = tier3.error;
    }

    if (error?.code === '23505' && String(error.message).includes('unique_applicant_per_program')) {
      // A genuinely ACTIVE application blocks this one (closed records —
      // withdrawn / rejected / duplicate — are excluded by the lookup and
      // by the index itself, so they never land here). Answer with a
      // working path, in the applicant's language: the existing record's
      // reference number, the public status tracker (reference + email,
      // no account needed), and the Admissions phone. The old bare string
      // pointed at a status check that did not exist for PARIS applicants
      // (live E2E, Dec 18, 2026).
      const submitLocale = body.locale === 'es' ? 'es' : 'en';
      const blocking = await findBlockingApplication(
        supabase,
        { email: body.email, phone: normalizedPhone, programId, programSlug: program },
        applicationMatchesProgram,
      ).catch(() => null);
      const referenceNumber = blocking?.reference_number ?? blocking?.id ?? null;
      return NextResponse.json(
        {
          ok: false,
          duplicate: true,
          error: referenceNumber
            ? duplicateApplicationMessage(submitLocale, {
                referenceNumber,
                admissionsPhone: PLATFORM_DEFAULTS.mainPhone,
              })
            : submitLocale === 'es'
              ? `Ya existe una solicitud activa para este programa. Llame a Admisiones al ${PLATFORM_DEFAULTS.mainPhone} y le ayudarán a consultar su estado. No es necesario enviar otra solicitud.`
              : `An application already exists for this program. Call Admissions at ${PLATFORM_DEFAULTS.mainPhone} and they can look up its status with you. You do not need to submit another application.`,
          referenceNumber,
          statusUrl: referenceNumber ? applicationStatusTrackUrl(referenceNumber) : '/apply/track',
          admissionsPhone: PLATFORM_DEFAULTS.mainPhone,
        },
        { status: 409, headers: corsHeadersForOrigin(origin, allowedOrigins) },
      );
    }

    if (error || !data) {
      logger.error('[api/applications] All insert tiers failed', {
        code: (error as any)?.code,
        message: (error as any)?.message,
        details: (error as any)?.details,
        hint: (error as any)?.hint,
        program,
        email: body.email,
      });
      return NextResponse.json(
        {
          error:
            body.locale === 'es'
              ? `No se pudo guardar la solicitud. Llame al ${PLATFORM_DEFAULTS.mainPhone} para recibir ayuda inmediata.`
              : `Failed to save application. Please call ${PLATFORM_DEFAULTS.mainPhone} for immediate assistance.`,
          debug: process.env.NODE_ENV === 'development' ? (error as any)?.message : undefined,
        },
        { status: 500 },
      );
    }

    // Capture the submitted identity packet before paid activation so its
    // assembly sees the complete packet (the paid user is the session user,
    // known before this insert). Non-paid capture happens after provisioning
    // below, once the user id exists.
    const identityPacket = identityPacketFromBody(body);
    let identitySsnStored = false;
    if (paidEvidence) {
      // Unconditional for the same reason as the full-application path:
      // an empty packet still links staged identity documents (L-01).
      const capture = await captureApplicationIdentity(supabase, {
        userId: paidEvidence.user.id,
        applicationId: data.id,
        email: body.email,
        programSlug: program,
        packet: identityPacket,
      });
      identitySsnStored = capture.ssnStored;
    }

    // Activate verified self-pay enrollment before sending admission notices.
    const dashboardUrl = paidEvidence ? await activatePaidApplication(paidEvidence, data.id) : null;
    if (dashboardUrl) applicationStatus = 'enrolled';
    let userId: string | null = paidEvidence?.user.id ?? null;
    let passwordSetupLink: string | null = null;

    if (!paidEvidence) {
      try {
        const programSlug = body.programSlug || body.preferredProgramId || '';
        const { data: programRow } = await supabase
          .from('programs')
          .select('title')
          .eq('slug', programSlug)
          .maybeSingle();
        const programName =
          programRow?.title ||
          programSlug.replace(/-/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()) ||
          'your program';

        const provision = await provisionAccount({
          db: supabase,
          email: body.email,
          fullName: (body.firstName + ' ' + body.lastName).trim() || body.email,
          phone: body.phone || null,
          programName,
          programSlug,
          postLoginUrl: '/onboarding/learner',
          enrollmentStatus: 'pending',
          sendWelcomeEmail: false,
          dateOfBirth: body.dateOfBirth || null,
          address: {
            street: body.address || null,
            city: body.city || null,
            state: body.state || null,
            zip: body.zip || null,
          },
        });

        if (provision.error) {
          logger.warn('[Applications] provisionAccount non-fatal', {
            error: provision.error,
            email: body.email,
          });
        } else {
          userId = provision.userId ?? null;
          passwordSetupLink = provision.passwordSetupLink ?? null;
          logger.info('[Applications] Account provisioned', {
            userId,
            isNewUser: provision.isNewUser,
          });
        }

        // Link provisioned userId back to the application row
        if (userId && data?.id) {
          const { error: linkError } = await supabase
            .from('applications')
            .update({ user_id: userId })
            .eq('id', data.id);
          if (linkError) {
            // PostgREST resolves with { error } on failed writes; a rejected
            // Promise handler alone silently lost this critical binder linkage.
            logger.warn('[Applications] Failed to link user_id', {
              applicationId: data.id, code: linkError.code,
            });
          }
        }
      } catch (provisionError) {
        // The application is already committed. Ancillary account failures must
        // never tell the applicant the submission failed or make them reapply.
        logger.warn('[Applications] Account provisioning failed after application saved', {
          applicationId: data.id,
          error: provisionError instanceof Error ? provisionError.message : String(provisionError),
        });
      }

      // Identity capture for the provisioned account (paid capture ran above,
      // before activation). Runs with an empty packet too, so staged
      // identity documents link and approve at submission (L-01).
      if (userId) {
        const capture = await captureApplicationIdentity(supabase, {
          userId,
          applicationId: data.id,
          email: body.email,
          programSlug: program,
          packet: identityPacket,
        });
        identitySsnStored = capture.ssnStored;
      }
    }

    await syncTaxIdFollowUp(supabase, data.id, {
      deferred: body.taxIdType === 'later',
      received: identitySsnStored,
    });

    logger.info('[Applications] Saved', {
      applicationId: data.id,
      fundingType,
      eligibilityStatus,
      applicationStatus,
    });

    // Send email notifications - direct call, no self-fetch
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || PLATFORM_DEFAULTS.siteUrl;
    let emailStatus: { student: string; staff: string } = {
      student: 'not-attempted',
      staff: 'not-attempted',
    };
    const isolatedQa = shouldSuppressIsolatedQaApprovalNotifications(body.email);
    if (isolatedQa) {
      emailStatus = { student: 'suppressed-qa', staff: 'suppressed-qa' };
    } else try {
      logger.info('[Applications] Sending confirmation email', {
        to: body.email,
        ref: referenceNumber,
        hasPasswordLink: !!passwordSetupLink,
      });

      // Build password setup section (only for new users)
      const passwordSection = passwordSetupLink
        ? '<div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 20px; margin: 20px 0;">' +
          '<h3 style="margin-top: 0; color: #065f46;">Your Student Account Is Ready</h3>' +
          '<p style="margin-bottom: 16px;">We created your student portal account. Set your password to log in:</p>' +
          '<p style="text-align: center; margin: 16px 0;">' +
          '<a href="' +
          passwordSetupLink +
          '" style="display: inline-block; background: #ea580c; color: white; padding: 14px 32px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 16px;">Set Your Password &amp; Log In</a>' +
          '</p>' +
          '<p style="color: #64748b; font-size: 13px; margin-bottom: 0;">Secure password links expire; the setup page lets you request a fresh one. After setting your password, use your permanent portal login at <a href="' +
          siteUrls.login +
          '" style="color: #059669;">' +
          siteUrls.login +
          '</a></p>' +
          '</div>'
        : userId
        ? `<p>Your existing portal account is ready. <a href="${siteUrls.login}">Log in with your email and password</a> to continue. Your application and funding status are shown separately from portal access.</p>`
        : '';

      // Confirmation + onboarding email to applicant
      // Build next-steps content based on application status
      const fundingLabel: Record<string, string> = {
        wioa: 'WIOA (Workforce Innovation and Opportunity Act)',
        wrg: 'Workforce Ready Grant / Next Level Jobs',
        workone: 'WorkOne',
        jri: 'Job Ready Indy / Reentry funding',
      };
      const fundingName = fundingType ? fundingLabel[fundingType] || fundingType : null;
      const pendingWorkOneUrl = `${siteUrl}/apply/pending-workone?ref=${encodeURIComponent(referenceNumber)}&funding=${encodeURIComponent(fundingType || 'workone')}`;

      const nextStepsHtml = dashboardUrl
        ? `<p><a href="${dashboardUrl}">Open your student dashboard</a> to complete onboarding.</p>`
        : needsWorkOne
        ? `
        <div style="background: #fffbeb; border: 2px solid #f59e0b; border-radius: 8px; padding: 20px; margin: 20px 0;">
          <h3 style="margin-top: 0; color: #92400e;">Action Required - Complete Your WorkOne Intake</h3>
          <p style="color: #78350f;">You selected <strong>${fundingName}</strong> as your funding option. Your Elevate application is saved under reference <strong>${referenceNumber}</strong> and will remain the same application while WorkOne completes its eligibility and funding review.</p>
          <h4 style="color: #92400e; margin-bottom: 8px;">Your next steps:</h4>
          <ol style="color: #78350f; padding-left: 20px; line-height: 1.8;">
            <li>Maintain or create your Indiana Career Connect profile</li>
            <li>Complete your WorkOne intake appointment</li>
            <li>Receive your eligibility/funding decision from WorkOne</li>
            <li>Use your WorkOne progress link or contact Elevate so we can update this same application</li>
          </ol>
          <p style="margin-bottom: 12px; color: #78350f;"><strong>Do not submit a second application.</strong> Your current application and reference number remain active.</p>
          <a href="${pendingWorkOneUrl}" style="display: inline-block; background: #1d4ed8; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; margin-right: 8px;">Continue WorkOne Steps</a>
          <a href="https://www.in.gov/dwd/workone/workone-locations/" style="display: inline-block; background: #374151; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">Find a WorkOne Center</a>
        </div>
        ${passwordSection}
      `
        : isFunded
          ? `
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 20px; margin: 20px 0;">
          <h3 style="margin-top: 0; color: #1e40af;">Application Received - Pending Admin Review</h3>
          <p style="color: #1e3a8a;">You selected <strong>${fundingName}</strong> as your funding option. Your application has been received and is pending review by our enrollment team.</p>
          <h4 style="color: #1e40af; margin-bottom: 8px;">What happens next:</h4>
          <ol style="color: #1e3a8a; padding-left: 20px; line-height: 1.8;">
            <li>Our enrollment team reviews your application (1–2 business days)</li>
            <li>We verify your funding status with ${usesWorkOne ? 'WorkOne' : 'your funding partner'}</li>
            <li>Once verified, we contact you to complete enrollment and schedule your start date</li>
            <li>You begin training - no tuition due until funding is confirmed</li>
          </ol>
        </div>
        ${passwordSection}
      `
          : `
        <div style="background:#f0fdf4;border:1px solid #86efac;border-radius:8px;padding:20px;margin:20px 0;">
          <h3 style="margin-top:0;color:#14532d;">Application Received - Under Review</h3>
          <p style="color:#166534;">Your application for <strong>${body.program}</strong> has been received. Our enrollment team will review it and reach out within 1–2 business days.</p>
          <ol style="color:#166534;padding-left:20px;line-height:1.8;">
            <li>Enrollment team reviews your application</li>
            <li>We confirm your payment and program details</li>
            <li>You receive your account setup link and onboarding instructions by email</li>
            <li>You begin training</li>
          </ol>
          <p style="color:#166534;margin-bottom:0;"><strong>Questions?</strong> Call <a href="tel:${PLATFORM_DEFAULTS.mainPhone}" style="color:#ea580c;">${PLATFORM_DEFAULTS.mainPhone}</a> or email <a href="mailto:info@${PLATFORM_DEFAULTS.canonicalDomain}" style="color:#ea580c;">info@${PLATFORM_DEFAULTS.canonicalDomain}</a></p>
        </div>
        ${passwordSection}
      `;

      const emailSubject = needsWorkOne
        ? `Action Required - Complete WorkOne Intake [Ref: ${referenceNumber}]`
        : isFunded
          ? `Application Received - Pending Review [Ref: ${referenceNumber}]`
          : `Welcome to ${PLATFORM_DEFAULTS.orgName} - ${body.program} [Ref: ${referenceNumber}]`;

      const studentEmailResult = await sendEmail({
        to: body.email,
        subject: emailSubject,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <div style="padding: 24px; text-align: center; border-radius: 8px 8px 0 0; border-bottom: 2px solid #e5e7eb;">
              <h1 style="margin: 0; font-size: 24px;">${needsWorkOne ? 'Next Step Required' : 'Welcome to ' + PLATFORM_DEFAULTS.orgName + '!'}</h1>
            </div>
            <div style="padding: 24px; background: #ffffff; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
              <p style="font-size: 16px;">Hi ${body.firstName},</p>
              <p>Your application for <strong>${body.program}</strong> has been received${dashboardUrl ? ', your payment is verified, and your enrollment is active.' : needsWorkOne ? ', and it is being held while you complete the WorkOne step.' : isFunded ? ' and is pending admin review.' : ' and is under review.'}</p>

              ${nextStepsHtml}

              ${
                !needsWorkOne && !dashboardUrl
                  ? `
              <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin: 20px 0;">
                <h3 style="margin-top: 0; color: #ea580c;">Want to Talk Sooner?</h3>
                <p style="margin-bottom: 12px;">Schedule your advisor call now:</p>
                <a href="https://calendly.com/elevate4humanityedu" style="display: inline-block; background: #ea580c; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">Schedule Call Now</a>
              </div>`
                  : ''
              }

              <div style="background: #f9fafb; border: 1px solid #e5e7eb; border-radius: 8px; padding: 16px; margin: 20px 0;">
                <p style="margin: 0 0 8px 0; font-size: 14px; color: #64748b;">Your Reference Number:</p>
                <p style="margin: 0; font-size: 20px; font-weight: bold; font-family: monospace; color: #0f172a;">${referenceNumber}</p>
                <p style="margin: 8px 0 0 0; font-size: 12px; color: #64748b;">Application ID: ${data.id}</p>
              </div>

              <p>Questions? Call us at <a href="tel:${PLATFORM_DEFAULTS.mainPhone}" style="color: #ea580c; font-weight: bold;">${PLATFORM_DEFAULTS.mainPhone}</a> or email <a href="mailto:info@${PLATFORM_DEFAULTS.canonicalDomain}" style="color: #ea580c;">info@${PLATFORM_DEFAULTS.canonicalDomain}</a></p>
              <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
              <p style="color: #64748b; font-size: 13px; text-align: center;">
                ${PLATFORM_DEFAULTS.orgName} Career &amp; Technical Institute<br />
                ${organization.address}<br />
                <a href="${siteUrl}" style="color: #3b82f6;">${PLATFORM_DEFAULTS.canonicalDomain}</a>
              </p>
            </div>
          </div>
        `,
      });

      // Send staff email in parallel (don't wait for it to finish before responding)
      const staffSubject = needsWorkOne
        ? `! Pending WorkOne [${referenceNumber}]: ${body.firstName} ${body.lastName}`
        : isFunded
          ? `🔵 Admin Review Required [${referenceNumber}]: ${body.firstName} ${body.lastName} - ${fundingName}`
          : `New Application [${referenceNumber}]: ${body.firstName} ${body.lastName} - ${body.program}`;

      await logCommunication(supabase, {
        recipientEmail: body.email,
        templateKey: 'admissions_submitted',
        subject: emailSubject,
        applicationId: data.id,
        success: studentEmailResult.success,
        error: studentEmailResult.error,
      });

      const staffEmailResult = await sendEmail({
        to: 'elevate4humanityedu@gmail.com',
        subject: staffSubject,
        html: `
          <h2>New Application Received</h2>
          ${needsWorkOne ? `<div style="background:#fffbeb;border:2px solid #f59e0b;border-radius:8px;padding:16px;margin-bottom:16px;"><strong>! WORKONE STEP PENDING.</strong> Keep this application open. Do not enroll until funding is authorized, and update this same record when WorkOne evidence is received.</div>` : ''}
          ${isFunded && !needsWorkOne ? `<div style="background:#eff6ff;border:2px solid #3b82f6;border-radius:8px;padding:16px;margin-bottom:16px;"><strong>🔵 ADMIN REVIEW REQUIRED before enrollment.</strong> Verify ${fundingName} approval with the agency before approving this application.</div>` : ''}
          <p><strong>Reference:</strong> ${referenceNumber}</p>
          <p><strong>Name:</strong> ${body.firstName} ${body.lastName}</p>
          <p><strong>Email:</strong> ${body.email}</p>
          <p><strong>Phone:</strong> ${body.phone}</p>
          <p><strong>Program:</strong> ${body.program}</p>
          <p><strong>Location:</strong> ${body.city || 'N/A'}, ${body.zip || 'N/A'}</p>
          <p><strong>Preferred Contact:</strong> ${body.preferredContact || 'phone'}</p>
          <p><strong>Funding Type:</strong> ${fundingName || 'Self-pay / Not specified'}</p>
          <p><strong>Funding Eligibility Status:</strong> ${eligibilityStatus || 'N/A'}</p>
          <p><strong>Application Status:</strong> ${applicationStatus}</p>
          ${body.hasCaseManager ? `<p><strong>Has Case Manager:</strong> ${body.hasCaseManager}</p>` : ''}
          ${body.caseManagerAgency ? `<p><strong>Agency:</strong> ${body.caseManagerAgency}</p>` : ''}
          ${body.supportNeeds ? `<p><strong>Support Needs:</strong> ${body.supportNeeds}</p>` : ''}
          <div style="text-align:center;margin:24px 0;">
            <a href="${adminUrl(`/applications/review/${data.id}`)}" style="display:inline-block;background:#16a34a;color:#fff;padding:14px 32px;text-decoration:none;border-radius:8px;font-weight:700;font-size:15px;">Review Application -></a>
          </div>
          <p style="font-size:12px;color:#6b7280;text-align:center;">Application ID: ${data.id}</p>
        `,
      });

      if (staffEmailResult.success) {
        logger.info('[Applications] Staff email sent');
      } else {
        logger.error('[Applications] Staff email FAILED', undefined, {
          error: (staffEmailResult as any).error,
        });
      }
      emailStatus = {
        student: studentEmailResult.success
          ? 'sent'
          : (studentEmailResult as any).error || 'failed',
        staff: staffEmailResult.success ? 'sent' : (staffEmailResult as any).error || 'failed',
      };
    } catch (emailError) {
      logger.error(
        '[Applications] Email send threw exception',
        emailError instanceof Error ? emailError : undefined,
      );
      emailStatus = { student: 'exception', staff: 'exception' };
    }

    // Queue automation jobs for post-submission processing (non-blocking)
    if (!isolatedQa) try {
      const adminDb = await getAdminClient();
      if (adminDb) {
        const outcome = await enqueueApplicationSubmission(adminDb, {
          applicationId: data.id,
          programSlug: data.program_slug || data.program_interest || program || null,
          email: body.email,
          firstName: body.firstName,
          lastName: body.lastName,
          fundingType: body.fundingType || null,
        });
        logger.info('[Applications] Automation job outcome', { applicationId: data.id, outcome });
      } else {
        throw new Error('APPLICATION_AUTOMATION_DATABASE_UNAVAILABLE');
      }
    } catch (queueError) {
      logger.warn(
        '[Applications] Failed to queue automation job',
        queueError instanceof Error ? queueError.message : String(queueError),
      );
    }

    const requiresSelfPayCheckout =
      fullEnrollment &&
      !verifiedPaidInvoice &&
      String(fundingType || '').startsWith('self_pay') &&
      requiresSelfPayPayment;
    const nextStepUrl = needsWorkOne
      ? `/apply/pending-workone?ref=${encodeURIComponent(referenceNumber)}&funding=${encodeURIComponent(fundingType || 'workone')}`
      : requiresSelfPayCheckout
        ? `/programs/${encodeURIComponent(data.program_interest ?? program)}/payment-setup?ref=${encodeURIComponent(referenceNumber)}`
        : `/apply/success?ref=${encodeURIComponent(referenceNumber)}&program=${encodeURIComponent(data.program_interest ?? program)}`;

    return NextResponse.json(
      {
        ok: true,
        id: data.id,
        email: data.email,
        program: data.program_interest ?? program,
        referenceNumber: referenceNumber,
        applicationStatus: dashboardUrl ? 'enrolled' : applicationStatus,
        nextStepUrl: dashboardUrl || nextStepUrl,
        emailStatus,
      },
      { status: 200, headers: corsHeadersForOrigin(origin, allowedOrigins) },
    );
  } catch (error) {
    const allowedOrigins = getAllowedOrigins();
    const origin = getRequestOrigin(req);
    return NextResponse.json(
      {
        error: `Unexpected error. Please call ${PUBLIC_CONTACT_PHONE.display} for immediate assistance.`,
      },
      { status: 500, headers: corsHeadersForOrigin(origin, allowedOrigins) },
    );
  }
}
export const POST = withApiAudit('/api/applications', _POST);
