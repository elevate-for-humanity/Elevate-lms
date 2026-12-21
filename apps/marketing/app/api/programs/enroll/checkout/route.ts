import { EMT_INQUIRY_HREF, EMT_INQUIRY_MESSAGE, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import { catalogTuitionDollars } from '@/lib/programs/catalog-tuition';
import { InvoiceTermsConflict } from '@/lib/billing/revise-unpaid-program-invoice';
import { applyRateLimit } from '@/lib/api/withRateLimit';
/**
 * CANONICAL PROGRAM ENROLLMENT CHECKOUT
 *
 * This is the single, canonical endpoint for ALL program enrollments.
 * Every program (Barber, HVAC, CPR, etc.) must use this endpoint.
 *
 * Fulfillment contract:
 *   kind: 'program_enrollment'
 *   program_id: UUID from programs.id
 *   student_id: auth user id
 *   program_slug: slug for routing
 *   funding_source: 'self_pay' | 'workone' | 'wioa' | 'grant' | 'employer'
 *
 * The verified PayPal capture activates the pending enrollment after full payment.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';
import {
  assertFullPaymentOnly,
  createFullPaymentOrder,
  FullPaymentRequiredError,
} from '@/lib/billing/full-payment-checkout';
import { getPublicOrigin } from '@/lib/routing/public-origin';
import { ENCHANTED_HEARTS } from '@/lib/partners/enchanted-hearts';
import { resolveQuickBooksProgramPromotion } from '@/lib/payments/quickbooks-program-promotion';
import { getVerifiedProgramFunding } from '@/lib/programs/funding-registry';
import {
  ACCOUNT_REQUIRED_ERROR,
  ACCOUNT_REQUIRED_FOR_PAYMENT_ERROR,
  ACCOUNT_EMAIL_REQUIRED_ERROR,
  resolvePayerIdentity,
  type PayerIdentity,
} from '@/lib/billing/payer-identity';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

type FundingSource = 'self_pay' | 'workone' | 'wioa' | 'grant' | 'employer';

interface CheckoutRequest {
  program_id?: string;
  program_slug?: string;
  require_full_application?: boolean;
  funding_source?: FundingSource;
  payment_plan?: string;
  down_payment_cents?: number;
  coupon_code?: string;
  partner_key?: string;
  payment_method?: 'quickbooks' | 'paypal';
  /** Name/email collected on the enroll page before payment (store-form pattern). */
  payer_name?: string;
  payer_email?: string;
  /** Navigation context only; never proof of application ownership or invoice identity. */
  application_ref?: string;
}

export async function POST(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'payment');
  if (rateLimited) return rateLimited;
  try {
    const body: CheckoutRequest = await request.json();
    try {
      assertFullPaymentOnly(body);
    } catch (error) {
      if (error instanceof FullPaymentRequiredError)
        return NextResponse.json({ error: error.message }, { status: 400 });
      throw error;
    }
    const requiresFullApplication = body.require_full_application !== false;
    if (body.payment_plan && body.payment_plan !== 'full')
      return NextResponse.json({ error: 'Full tuition payment is required at checkout.' }, { status: 400 });
    if (body.payment_method && body.payment_method !== 'paypal')
      return NextResponse.json({ error: 'Choose PayPal to pay the full amount now.' }, { status: 400 });
    const {
      funding_source = 'self_pay',
      coupon_code = '',
      partner_key,
    } = body;

    const requestedProgramId = typeof body.program_id === 'string' ? body.program_id : '';
    const requestedProgramSlug = typeof body.program_slug === 'string' ? body.program_slug : '';
    if (!requestedProgramId && !requestedProgramSlug) {
      return NextResponse.json({ error: 'program_id or program_slug is required' }, { status: 400 });
    }

    // Validate funding_source
    const validFundingSources: FundingSource[] = [
      'self_pay',
      'workone',
      'wioa',
      'grant',
      'employer',
    ];
    if (!validFundingSources.includes(funding_source)) {
      return NextResponse.json({ error: 'Invalid funding_source' }, { status: 400 });
    }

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
    const authError = verifiedSession.error;

    // No privileged reads or checkout side effects before session verification.
    if (authError || !user) {
      return NextResponse.json(
        {
          error:
            funding_source === 'self_pay'
              ? ACCOUNT_REQUIRED_FOR_PAYMENT_ERROR
              : ACCOUNT_REQUIRED_ERROR,
          code: 'account_required',
        },
        { status: 401 },
      );
    }

    // The paid-application verifier compares invoice.customer_email with
    // auth.getUser().email. A profile email, application reference, or
    // caller-supplied form email cannot replace that account identity.
    const { data: profile } = await supabase
      .from('profiles')
      .select('email, full_name')
      .eq('id', user.id)
      .maybeSingle();
    const payerIdentity: PayerIdentity | null = resolvePayerIdentity({
      sessionName: profile?.full_name,
      sessionEmail: user.email,
      payerName: body.payer_name,
      payerEmail: body.payer_email,
    });

    // Read the published catalog only after the account boundary above.
    const admin = await requireAdminClient();
    let programQuery = admin
      .from('programs')
      .select('id, title, slug, price, tuition, total_cost, status, is_free, enrollment_state')
      .eq('published', true)
      .eq('is_active', true);
    programQuery = requestedProgramId
      ? programQuery.eq('id', requestedProgramId)
      : programQuery.eq('slug', requestedProgramSlug);
    const { data: program, error: programError } = await programQuery.maybeSingle();

    if (programError) {
      logger.error('Enrollment catalog lookup failed', programError);
      return NextResponse.json(
        { error: 'Program details are temporarily unavailable. Please try again.' },
        { status: 503 },
      );
    }
    if (!program) {
      return NextResponse.json({ error: 'Program not found' }, { status: 404 });
    }
    const program_id = program.id;
    if (isEmtInquiryOnly(program.slug)) {
      return NextResponse.json({ error: EMT_INQUIRY_MESSAGE, inquiryUrl: EMT_INQUIRY_HREF }, { status: 409 });
    }
    const payment_plan = 'full' as const;
    if (body.down_payment_cents !== undefined)
      return NextResponse.json({ error: 'Down payments and installment plans are not allowed at checkout.' }, { status: 400 });

    if (program.status !== 'active' || program.enrollment_state === 'closed') {
      return NextResponse.json(
        { error: 'Program is not available for enrollment' },
        { status: 400 },
      );
    }

    // Check for existing active enrollment. An unsuccessful lookup is not proof of absence.
    const { data: existingEnrollment, error: enrollmentLookupError } = await supabase
      .from('program_enrollments')
      .select('id, status')
      .eq('student_id', user.id)
      .eq('program_id', program_id)
      .in('status', ['active', 'pending', 'checkout_pending'])
      .maybeSingle();

    if (enrollmentLookupError) {
      logger.error('Existing enrollment lookup failed', enrollmentLookupError);
      return NextResponse.json(
        { error: 'Enrollment status is temporarily unavailable. Please try again.' },
        { status: 503 },
      );
    }

    if (existingEnrollment && existingEnrollment.status !== 'checkout_pending') {
      return NextResponse.json(
        { error: 'You are already enrolled in this program' },
        { status: 409 },
      );
    }

    // Calculate amount based on funding source
    const stickerPrice = catalogTuitionDollars(program);
    const stickerCents = Math.round(stickerPrice * 100);
    if (funding_source === 'self_pay' && (!Number.isSafeInteger(stickerCents) ||
        stickerCents < 0 || (stickerCents === 0 && program.is_free !== true))) {
      return NextResponse.json(
        {
          error:
            'Tuition is not published for this program yet. Contact admissions before checkout.',
        },
        { status: 409 },
      );
    }
    const agencyFundingRequested = funding_source !== 'self_pay';
    const publicFundingRequested = ['workone', 'wioa', 'grant'].includes(funding_source);
    const verifiedFunding = getVerifiedProgramFunding(program.slug);
    const publicFundingAllowed =
      funding_source === 'grant'
        ? Boolean(verifiedFunding?.etplListedFor2Exclusive && verifiedFunding.wrgEligible)
        : Boolean(
            verifiedFunding?.etplListedFor2Exclusive &&
            verifiedFunding.wioaEligible &&
            ['workone', 'wioa'].includes(funding_source),
          );

    if (publicFundingRequested && !publicFundingAllowed) {
      return NextResponse.json(
        {
          error:
            'This program does not have a verified public-funding checkout path for the selected source. Choose self-pay, employer sponsorship when documented, or contact admissions.',
        },
        { status: 409 },
      );
    }
    // A public-funding or employer-sponsorship request is not a payment
    // authorization. Keep the enrollment pending until written authorization
    // or sponsorship is recorded.
    const amountToCharge = agencyFundingRequested ? 0 : stickerPrice;

    const partnerProgram =
      ENCHANTED_HEARTS.programs.find((item) => item.programId === program.id) ?? null;
    if (
      ['enchanted-hearts', 'healthcare-training'].includes(partner_key || '') &&
      !partnerProgram
    ) {
      return NextResponse.json(
        { error: 'This program is not assigned to that partner.' },
        { status: 400 },
      );
    }
    if (
      partnerProgram &&
      !agencyFundingRequested &&
      coupon_code.trim()
    ) {
      return NextResponse.json(
        { error: 'This program requires full tuition payment without a promotion code.' },
        { status: 400 },
      );
    }
    let fullAmountCents = agencyFundingRequested
      ? 0
      : (partnerProgram?.retailPriceCents ?? Math.round(amountToCharge * 100));
    let appliedCoupon: { code: string; discountAmountCents: number; scope: 'deposit' | 'tuition' } | null = null;
    if (coupon_code.trim() && funding_source === 'self_pay') {
      const result = await resolveQuickBooksProgramPromotion({
        admin,
        code: coupon_code,
        amountCents: fullAmountCents,
        maximumDiscountCents: partnerProgram
          ? partnerProgram.retailPriceCents - partnerProgram.providerShareCents
          : undefined,
      });
      if ('error' in result) return NextResponse.json({ error: result.error }, { status: 400 });
      appliedCoupon = result.promotion;
      if (appliedCoupon.scope === 'deposit')
        return NextResponse.json({ error: 'Deposit-only promotions cannot be used for full-payment checkout.' }, { status: 400 });
      if (appliedCoupon.scope === 'tuition') fullAmountCents -= appliedCoupon.discountAmountCents;
    }
    const amountCents = fullAmountCents;
    // A pending paid-checkout row may already own an invoice. Do not report a
    // funding authorization or free enrollment against that unchanged row.
    if (existingEnrollment && (agencyFundingRequested || amountCents === 0)) {
      return NextResponse.json(
        { error: 'A payment request already exists. Contact admissions to change the funding or payment terms.' },
        { status: 409 },
      );
    }
    const scheduleDescription = 'Tuition payment in full.';

    // Paid checkouts must use the same account email as payment verification.
    // Preserve the existing contact fallback only for non-payment requests.
    const customerEmail = payerIdentity?.email || profile?.email || user.email || '';
    const customerName = payerIdentity?.displayName || profile?.full_name || customerEmail;
    if (funding_source === 'self_pay' && amountCents > 0 && !payerIdentity) {
      return NextResponse.json({ error: ACCOUNT_EMAIL_REQUIRED_ERROR }, { status: 400 });
    }

    const lmsUrl = (
      process.env.NEXT_PUBLIC_LMS_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      'https://app.elevateforhumanity.org'
    ).replace(/\/$/, '');

    const partnerHolderId = partnerProgram ? ENCHANTED_HEARTS.programHolderId : null;
    if (partnerHolderId) {
      const { data: assignment } = await admin
        .from('program_holder_programs')
        .select('id')
        .eq('program_holder_id', partnerHolderId)
        .eq('program_id', program.id)
        .eq('status', 'active')
        .maybeSingle();
      if (!assignment) {
        return NextResponse.json(
          { error: 'Partner assignment is not active yet.' },
          { status: 409 },
        );
      }
    }
    const fullApplicationRequired = !partnerProgram || requiresFullApplication;
    const pending =
      existingEnrollment?.status === 'checkout_pending'
        ? { data: { id: existingEnrollment.id }, error: null }
        : await admin
            .from('program_enrollments')
            .insert({
              program_id: program.id,
              program_slug: program.slug,
              student_id: user.id,
              user_id: user.id,
              email: customerEmail,
              full_name: customerName,
              funding_source,
              status: agencyFundingRequested
                ? 'pending'
                : amountCents > 0
                  ? 'checkout_pending'
                  : 'active',
              payment_status: agencyFundingRequested
                ? 'authorization_pending'
                : amountCents > 0
                  ? 'pending'
                  : 'paid',
              enrollment_state: agencyFundingRequested
                ? 'pending_funding_verification'
                : amountCents > 0
                  ? 'payment_required'
                  : 'active',
              next_required_action: agencyFundingRequested
                ? 'FUNDING_AUTHORIZATION'
                : amountCents > 0
                  ? 'PAYMENT'
                  : 'ONBOARDING',
              amount_paid_cents: 0,
              payment_amount_cents: amountCents,
              billing_provider: amountCents > 0 ? 'paypal' : null,
              program_holder_id: partnerHolderId,
            })
            .select('id')
            .single();
    if (pending.error || !pending.data)
      throw new Error(pending.error?.message || 'Enrollment could not be prepared.');

    if (agencyFundingRequested) {
      return NextResponse.json({
        success: true,
        authorization_pending: true,
        url: `${lmsUrl}/lms/dashboard?funding=authorization-pending`,
        enrollment_id: pending.data.id,
      });
    }
    if (amountCents === 0) {
      return NextResponse.json({
        success: true,
        url: `${lmsUrl}/lms/dashboard?enrollment=created`,
        enrollment_id: pending.data.id,
      });
    }

    if (!payerIdentity) {
      return NextResponse.json({ error: ACCOUNT_EMAIL_REQUIRED_ERROR }, { status: 400 });
    }
    const publicOrigin = getPublicOrigin(request, 'https://www.elevateforhumanity.org');
    const referenceId = `program:${pending.data.id}`;
    const payment = await createFullPaymentOrder({
      db: admin,
      surface: 'program_enrollment',
      referenceId,
      checkoutAttemptId: referenceId,
      customerExternalKey: `user:${user.id}`,
      customerEmail,
      fulfillmentType: 'program_enrollment',
      fulfillmentPayload: {
        enrollment_id: pending.data.id,
        full_application_required: fullApplicationRequired,
        required_amount_cents: amountCents,
        total_tuition_cents: fullAmountCents,
        amount_cents: amountCents,
        program_id: program.id,
        program_slug: program.slug,
        student_id: user.id,
        program_holder_id: partnerHolderId,
        coupon_code: appliedCoupon?.code || null,
        discount_amount_cents: appliedCoupon?.discountAmountCents || 0,
        payment_plan,
      },
      description: `Enrollment in ${program.title}. ${scheduleDescription}${appliedCoupon ? ` Coupon ${appliedCoupon.code}.` : ''}`,
      lines: [
        {
          name: program.title,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      returnUrl: `${publicOrigin}/checkout/paypal/return?reference=${encodeURIComponent(referenceId)}`,
      cancelUrl: `${publicOrigin}/programs/${encodeURIComponent(program.slug)}?payment=cancelled`,
      idempotencyKey: `program-full-payment:${pending.data.id}`,
    });
    logger.info('Program enrollment checkout created', {
      providerSessionId: payment.providerSessionId,
      programId: program.id,
      programSlug: program.slug,
      studentId: user.id,
      fundingSource: funding_source,
      amountCents,
    });

    return NextResponse.json({
      success: true,
      url: payment.checkoutUrl,
      checkoutUrl: payment.checkoutUrl,
      providerSessionId: payment.providerSessionId,
      provider: 'paypal',
      amountCents: payment.totalCents,
      coupon: appliedCoupon,
    });
  } catch (error) {
    if (error instanceof InvoiceTermsConflict) {
      const msg = error.message;
      return NextResponse.json({ error: msg }, { status: 409 });
    }
    logger.error(
      'Program enrollment checkout error',
      error instanceof Error ? error : new Error(String(error)),
    );
    // Unknown provider and database errors can contain credentials or
    // applicant details. Keep those diagnostics server-side.
    return NextResponse.json(
      { error: 'Checkout could not be completed. Please try again or contact admissions.' },
      { status: 500 },
    );
  }
}

/**
 * GET - Return API documentation
 */
export async function GET() {
  return NextResponse.json({
    name: 'Program Enrollment Checkout API',
    description: 'Canonical endpoint for all program enrollments',
    method: 'POST',
    authentication: 'Required (user must be logged in)',
    request: {
      program_id: 'UUID - Required - The program ID from programs.id',
      funding_source:
        'Optional - One of: self_pay, workone, wioa, grant, employer (default: self_pay)',
    },
    response: {
      success: 'boolean',
      url: 'PayPal approval URL to redirect the user',
      providerSessionId: 'PayPal order ID for tracking',
    },
    payment_confirmation:
      'The pending enrollment becomes active only after PayPal capture is verified.',
  });
}
