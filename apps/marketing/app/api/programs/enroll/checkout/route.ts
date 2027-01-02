import { EMT_INQUIRY_HREF, EMT_INQUIRY_MESSAGE, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';
import { catalogTuitionDollars } from '@/lib/programs/catalog-tuition';
import { programInstallmentTerms, installmentSchedule, firstWeeklyInvoiceDate } from '@/lib/programs/installment-terms';
import { InvoiceTermsConflict } from '@/lib/billing/revise-unpaid-program-invoice';
import { activateProgramInstallments } from '@/lib/billing/activate-program-installments';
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
 * The QuickBooks webhook activates the pending enrollment after invoice payment.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';
import { logger } from '@/lib/logger';
import { requireAdminClient } from '@/lib/supabase/admin';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { affirm } from '@/lib/affirm/client';
import { hydrateProcessEnv } from '@/lib/secrets';
import { isAffirmInvoiceAmount } from '@/lib/billing/invoice-checkout';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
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
import {
  notifyAdminOfCheckoutStarted,
  type CheckoutStartedNotice,
} from '@/lib/billing/notify-checkout-started';

/**
 * Checkout-entry admin notification (Elizabeth/admin), wired into the
 * existing notification machinery by lib/billing/notify-checkout-started.ts
 * (notification_outbox 'admin_alert' + admissions email, deduped per
 * enrollment). Notification must never fail or delay a checkout: the helper
 * is non-throwing, and this wrapper catches anything left.
 */
async function safeNotifyCheckoutStarted(admin: unknown, notice: CheckoutStartedNotice) {
  try {
    await notifyAdminOfCheckoutStarted(admin, notice);
  } catch (error) {
    logger.error(
      'Checkout-started admin notification failed',
      error instanceof Error ? error : new Error(String(error)),
      { enrollmentId: notice.enrollmentId },
    );
  }
}

type FundingSource = 'self_pay' | 'workone' | 'wioa' | 'grant' | 'employer';

interface CheckoutRequest {
  program_id?: string;
  program_slug?: string;
  require_full_application?: boolean;
  funding_source?: FundingSource;
  payment_plan?: 'full' | 'installments';
  down_payment_cents?: number;
  coupon_code?: string;
  partner_key?: string;
  payment_method?: 'quickbooks' | 'affirm';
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
    const requiresFullApplication = body.require_full_application !== false;
    const paymentMethod = body.payment_method ?? 'quickbooks';
    if (body.payment_plan && !['full', 'installments'].includes(body.payment_plan))
      return NextResponse.json({ error: 'Invalid payment plan.' }, { status: 400 });
    if (!['quickbooks', 'affirm'].includes(paymentMethod))
      return NextResponse.json({ error: 'Choose a supported payment method.' }, { status: 400 });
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
      .select(
        'id, title, slug, price, tuition, total_cost, status, is_free, enrollment_state',
      )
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
    const payment_plan = body.payment_plan ?? (/apprentice/i.test(program.slug) ? 'installments' : 'full');
    if (body.down_payment_cents !== undefined &&
        (payment_plan !== 'installments' || funding_source !== 'self_pay' || !/apprentice/i.test(program.slug)))
      return NextResponse.json({ error: 'A custom down payment requires the apprenticeship payment plan.' }, { status: 400 });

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
      (payment_plan !== 'full' || coupon_code.trim())
    ) {
      return NextResponse.json(
        { error: 'This program requires full tuition payment without a promotion code.' },
        { status: 400 },
      );
    }
    let fullAmountCents = agencyFundingRequested
      ? 0
      : (partnerProgram?.retailPriceCents ?? Math.round(amountToCharge * 100));
    let requestedDownCents = getInitialProgramInvoiceCents(program.slug, fullAmountCents);
    if (payment_plan === 'installments' && funding_source === 'self_pay') {
      try {
        requestedDownCents = programInstallmentTerms(program.slug, fullAmountCents, body.down_payment_cents).downPaymentCents;
      } catch (error) {
        const msg = error instanceof Error ? error.message : '';
        return NextResponse.json({ error: msg || 'Invalid down payment.' }, { status: 400 });
      }
    }
    let appliedCoupon: { code: string; discountAmountCents: number; scope: 'deposit' | 'tuition' } | null = null;
    if (coupon_code.trim() && funding_source === 'self_pay') {
      const result = await resolveQuickBooksProgramPromotion({
        admin,
        code: coupon_code,
        amountCents: fullAmountCents,
        depositCents: payment_plan === 'installments' ? requestedDownCents : undefined,
        maximumDiscountCents: partnerProgram
          ? partnerProgram.retailPriceCents - partnerProgram.providerShareCents
          : undefined,
      });
      if ('error' in result) return NextResponse.json({ error: result.error }, { status: 400 });
      appliedCoupon = result.promotion;
      if (appliedCoupon.scope === 'tuition') fullAmountCents -= appliedCoupon.discountAmountCents;
    }
    const amountCents =
      funding_source === 'self_pay' && payment_plan === 'installments'
        ? Math.min(requestedDownCents, fullAmountCents) - (appliedCoupon?.scope === 'deposit' ? appliedCoupon.discountAmountCents : 0)
        : fullAmountCents;
    // A pending paid-checkout row may already own an invoice. Do not report a
    // funding authorization or free enrollment against that unchanged row.
    if (existingEnrollment && (agencyFundingRequested || amountCents === 0)) {
      return NextResponse.json(
        { error: 'A payment request already exists. Contact admissions to change the funding or payment terms.' },
        { status: 409 },
      );
    }
    const billingTerms = installmentSchedule(program.slug, fullAmountCents - amountCents);
    const scheduleDescription = billingTerms.installmentCount
      ? `$${(amountCents / 100).toFixed(2)} down; remaining tuition $${(billingTerms.balanceCents / 100).toFixed(2)} in up to ${billingTerms.installmentCount} ${billingTerms.cadence} payments of $${(billingTerms.installmentCents / 100).toFixed(2)}; final payment $${(billingTerms.finalInstallmentCents / 100).toFixed(2)}.`
      : 'Tuition payment in full.';

    // Paid invoices must use the same account email as payment verification.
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
    // Reject invalid or unavailable paid financing before creating a pending enrollment.
    // Funding-only and free paths do not call the financing provider.
    if (!agencyFundingRequested && amountCents > 0) {
      if (paymentMethod === 'affirm' && payment_plan !== 'full')
        return NextResponse.json(
          { error: 'Choose full tuition for Affirm checkout.' },
          { status: 400 },
        );
      if (paymentMethod === 'affirm') {
        if (!isAffirmInvoiceAmount(amountCents))
          return NextResponse.json(
            { error: 'This amount is not eligible for Affirm financing.' },
            { status: 400 },
          );
        await hydrateProcessEnv();
        affirm.tryLateConfig();
        if (!affirm.isConfigured())
          return NextResponse.json(
            { error: 'Affirm is temporarily unavailable. Please choose QuickBooks payment.' },
            { status: 503 },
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
              billing_provider: amountCents > 0 ? 'quickbooks' : null,
              program_holder_id: partnerHolderId,
            })
            .select('id')
            .single();
    if (pending.error || !pending.data)
      throw new Error(pending.error?.message || 'Enrollment could not be prepared.');

    if (agencyFundingRequested) {
      // Checkout genuinely started: the pending enrollment row above exists
      // and the funding-authorization request is recorded against it.
      await safeNotifyCheckoutStarted(admin, {
        enrollmentId: pending.data.id,
        studentName: customerName,
        studentEmail: customerEmail,
        programTitle: program.title,
        programSlug: program.slug,
        fundingSource: funding_source,
        amountCents: 0,
        totalTuitionCents: fullAmountCents,
        checkoutKind: 'funding_authorization',
      });
      return NextResponse.json({
        success: true,
        authorization_pending: true,
        url: `${lmsUrl}/lms/dashboard?funding=authorization-pending`,
        checkoutUrl: `${lmsUrl}/lms/dashboard?funding=authorization-pending`,
        enrollment_id: pending.data.id,
      });
    }
    if (amountCents === 0) {
      // Checkout genuinely started: the enrollment row above was created active.
      await safeNotifyCheckoutStarted(admin, {
        enrollmentId: pending.data.id,
        studentName: customerName,
        studentEmail: customerEmail,
        programTitle: program.title,
        programSlug: program.slug,
        fundingSource: funding_source,
        amountCents: 0,
        totalTuitionCents: fullAmountCents,
        checkoutKind: 'free_enrollment',
      });
      return NextResponse.json({
        success: true,
        url: `${lmsUrl}/lms/dashboard?enrollment=created`,
        checkoutUrl: `${lmsUrl}/lms/dashboard?enrollment=created`,
        enrollment_id: pending.data.id,
      });
    }

    if (!payerIdentity) {
      return NextResponse.json({ error: ACCOUNT_EMAIL_REQUIRED_ERROR }, { status: 400 });
    }
    const invoice = await createQuickBooksBillingProvider(admin).createManualInvoice({
      idempotencyKey: `program:${pending.data.id}`,
      allowUnpaidProgramRevision: body.payment_plan !== undefined && paymentMethod === 'quickbooks',
      customer: {
        externalKey: `user:${user.id}`,
        displayName: customerName,
        email: customerEmail,
      },
      lines: [
        {
          canonicalKey: `program-${program.slug}`,
          name: program.title,
          description: `Enrollment in ${program.title}. ${scheduleDescription}${appliedCoupon ? ` Coupon ${appliedCoupon.code}.` : ''}`,
          quantity: 1,
          unitAmountCents: amountCents,
        },
      ],
      dueDate: new Date().toISOString().slice(0, 10),
      memo: `Program enrollment ${pending.data.id}. Tuition $${(fullAmountCents / 100).toFixed(2)}. ${scheduleDescription}`,
      fulfillment: {
        type: 'program_enrollment',
        payload: {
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
      },
    });
    if (!invoice.paymentUrl && paymentMethod === 'quickbooks')
      throw new Error('QuickBooks created the invoice but online payment links are not enabled.');
    if (invoice.totalCents !== amountCents)
      return NextResponse.json({ error: 'An existing payment request has different terms. Contact admissions before paying.' }, { status: 409 });
    const trackedInvoice = await admin.from('billing_invoices').select('id')
      .eq('idempotency_key', `program:${pending.data.id}`).single();
    if (trackedInvoice.error) throw new Error('Payment request could not be tracked.');
    // School invoice liabilities are recorded by confirmed-payment fulfillment,
    // separately from the graduation/PayPal payout workflow.
    if (payment_plan === 'installments' && fullAmountCents > amountCents) {
      const balanceCents = fullAmountCents - amountCents;
      const terms = billingTerms;
      const installmentCents = terms.installmentCents;
      const weekly = terms.cadence === 'weekly';
      const next = new Date();
      next.setUTCMonth(next.getUTCMonth() + 1);
      const schedule = await admin.from('billing_schedules').upsert(
        {
          customer_external_key: `user:${user.id}`,
          customer_name: customerName,
          customer_email: customerEmail,
          canonical_product_key: `program-installments-${program.id}`,
          product_name: `${program.title} installment`,
          provider: 'quickbooks',
          amount_cents: installmentCents,
          cadence: weekly ? 'weekly' : 'monthly',
          next_invoice_date: weekly ? firstWeeklyInvoiceDate() : next.toISOString().slice(0, 10),
          remaining_invoices: terms.installmentCount,
          enrollment_id: pending.data.id,
          status: fullApplicationRequired ? 'paused' : 'active',
          updated_at: new Date().toISOString(),
          fulfillment_type: 'tuition_payment',
          fulfillment_payload: {
            enrollment_id: pending.data.id,
            user_id: user.id,
            amount_cents: installmentCents,
            remaining_tuition_cents: balanceCents,
            initial_invoice_id: trackedInvoice.data.id,
            initial_payment_amount_cents: amountCents,
            total_tuition_cents: fullAmountCents,
            program_id: program.id,
            program_slug: program.slug,
            student_id: user.id,
          },
        },
        { onConflict: 'provider,customer_external_key,canonical_product_key' },
      );
      if (schedule.error) {
        logger.error('Program enrollment installment schedule failed', { error: schedule.error.message });
        throw new Error('Initial invoice created but installment schedule failed');
      }
      if (fullApplicationRequired) {
        // A learner can pay an already-open provider link while this retry is
        // saving its schedule. Recheck after upsert so a concurrently completed
        // application cannot leave the matching weekly schedule paused.
        const current = await admin.from('program_enrollments')
          .select('status,payment_status,payment_reference,amount_paid_cents')
          .eq('id', pending.data.id).eq('student_id', user.id).maybeSingle();
        if (current.error) throw new Error('Enrollment payment state could not be reconciled.');
        if (current.data?.status === 'active' && current.data.payment_status === 'paid' &&
            current.data.payment_reference === trackedInvoice.data.id && Number(current.data.amount_paid_cents) === amountCents)
          await activateProgramInstallments(admin, { userId: user.id, programId: program.id,
            invoiceId: trackedInvoice.data.id, paidCents: amountCents, tuitionCents: fullAmountCents });
      }
    } else if (/apprentice/i.test(program.slug)) {
      const stopped = await admin.from('billing_schedules').update({ status: 'canceled', updated_at: new Date().toISOString() })
        .eq('provider', 'quickbooks').eq('customer_external_key', `user:${user.id}`)
        .eq('canonical_product_key', `program-installments-${program.id}`).in('status', ['paused', 'active']);
      if (stopped.error) throw new Error('The previous installment schedule could not be stopped. Refresh checkout before paying.');
    }

    logger.info('Program enrollment checkout created', {
      invoiceId: invoice.providerInvoiceId,
      programId: program.id,
      programSlug: program.slug,
      studentId: user.id,
      fundingSource: funding_source,
      amountCents,
    });

    // Checkout genuinely started: the checkout_pending enrollment exists,
    // the amount was computed, and the payment invoice/order was created
    // and tracked above. Notify Elizabeth/admin of the checkout entry;
    // failures here are caught inside safeNotifyCheckoutStarted and can
    // never fail or delay this checkout response.
    await safeNotifyCheckoutStarted(admin, {
      enrollmentId: pending.data.id,
      studentName: customerName,
      studentEmail: customerEmail,
      programTitle: program.title,
      programSlug: program.slug,
      fundingSource: funding_source,
      amountCents,
      totalTuitionCents: fullAmountCents,
      paymentPlan: payment_plan,
      paymentMethod,
      billingInvoiceId: trackedInvoice.data.id,
      providerInvoiceId: invoice.providerInvoiceId,
      checkoutKind: 'paid_checkout',
    });

    const checkoutUrl =
      paymentMethod === 'affirm'
        ? `https://app.${PLATFORM_DEFAULTS.canonicalDomain}/account/payment-methods`
        : invoice.paymentUrl;
    return NextResponse.json({
      success: true,
      url: checkoutUrl,
      checkoutUrl,
      invoice_id: invoice.providerInvoiceId,
      billing_invoice_id: trackedInvoice.data.id,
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
      program_id: 'UUID - The program ID from programs.id (or send program_slug instead)',
      funding_source:
        'Optional - One of: self_pay, workone, wioa, grant, employer (default: self_pay)',
    },
    response: {
      success: 'boolean',
      url: 'QuickBooks Pay Now URL to redirect the user',
      invoice_id: 'QuickBooks invoice ID for tracking',
    },
    webhook_provisioning:
      'When QuickBooks reports the invoice paid, the pending enrollment becomes active.',
  });
}
