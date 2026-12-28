import { fulfillCleaningPayment } from '@/lib/cleaning/fulfillment';
import 'server-only';
import { queueApprenticeshipWelcome, queuePaidProgramWelcome } from '@/lib/enrollment/apprenticeship-welcome';
import { grantPaidEnrollmentAccess } from '@/lib/enrollment/paid-access.mjs';
import { randomBytes } from 'node:crypto';
import { nextInvoiceDate } from '@/lib/billing/schedule';
import { fulfillPlatformSaasSubscription } from '@/lib/platform/fulfillment';
import type { BasePlanId, BillingInterval } from '@/lib/store/platform-pricing';
import { sendEmail } from '@/lib/email/sendgrid';
import { TESTING_CENTER } from '@/lib/testing/testing-config';
import { testingAppointmentLabel, testingCalendarUrl } from '@/lib/testing/booking-calendar';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { notifyAdminOfStudentPayment } from '@/lib/billing/notify-student-payment';
import { notifyAdminOfTestingBooking } from '@/lib/billing/notify-testing-booking';
import { recordSchoolInvoiceOrder, schoolInvoiceSnapshot } from '@/lib/billing/school-invoice-order';
import { initialTuitionPaymentSummary } from '@/lib/billing/enrollment-payment-summary';

type Database = any;

function confirmationCode(): string {
  return randomBytes(6).toString('base64url').toUpperCase().slice(0, 8);
}

export async function fulfillPaidBillingInvoice(
  db: Database,
  job: {
    billing_invoice_id: string;
    fulfillment_type: string;
    payload: any;
    paid_at?: string;
    customer_email?: string;
  },
) {
  const payload = job.payload || {};
  if (job.fulfillment_type === 'cleaning_membership' || job.fulfillment_type === 'cleaning_job') {
    await fulfillCleaningPayment(db, job.fulfillment_type, job.billing_invoice_id);
    return;
  }
  if (job.fulfillment_type === 'tuition_payment') {
    const payment = await db.from('payment_logs').upsert(
      {
        user_id: payload.user_id,
        student_id: payload.user_id,
        amount: Number(payload.amount_cents),
        currency: 'usd',
        status: 'completed',
        payment_option: payload.billing_provider === 'paypal' ? 'paypal_full_payment' : 'quickbooks_invoice',
        payment_type: 'tuition_installment',
        program_slug: payload.program_slug,
        billing_provider: payload.billing_provider || 'quickbooks',
        billing_invoice_id: job.billing_invoice_id,
        completed_at: new Date().toISOString(),
        metadata: {
          program_enrollment_id: payload.enrollment_id,
        },
      },
      { onConflict: 'billing_invoice_id' },
    );
    if (payment.error) throw new Error(payment.error.message);
    const enrollment = await db
      .from('program_enrollments')
      .update({
        billing_provider: 'quickbooks',
        provider_subscription_id: payload.schedule_reference,
        payment_status: 'paid',
        updated_at: new Date().toISOString(),
      })
      .eq('id', payload.enrollment_id);
    if (enrollment.error) throw new Error(enrollment.error.message);
    // An installment payment is a verified payment event: if the
    // enrollment was created before the access fields existed, this is the
    // repair point that grants access — but only when the row would then
    // pass the approved-paid gate (grantPaidEnrollmentAccess is oracle-
    // gated, so unpaid, deposit-only, agency-pending and revoked rows
    // are left alone).
    await grantPaidEnrollmentAccess(db, payload.enrollment_id);
    await notifyAdminOfStudentPayment(db, job.billing_invoice_id, payload);
    return;
  }
  if (job.fulfillment_type === 'tenant_offer') {
    const { data: order, error: orderError } = await db
      .from('tenant_orders')
      .select('id,status,amount_total,currency,tenant_id,offer_id')
      .eq('id', payload.tenant_order_id)
      .maybeSingle();
    if (orderError || !order)
      throw new Error(orderError?.message || 'Tenant marketplace order was not found.');
    if (
      Number(order.amount_total) !== Number(payload.amount_cents) ||
      order.offer_id !== payload.offer_id
    )
      throw new Error('Tenant marketplace payment does not match its order snapshot.');
    const feeCents = Math.floor(
      (Number(order.amount_total) * Number(payload.platform_fee_bps || 0)) / 10_000,
    );
    const payable = await db.from('provider_payables').upsert(
      {
        billing_invoice_id: job.billing_invoice_id,
        source_type: 'tenant_offer',
        source_order_id: order.id,
        source_item_id: '00000000-0000-0000-0000-000000000000',
        provider_id: payload.provider_id,
        gross_amount_cents: Number(order.amount_total),
        platform_fee_cents: feeCents,
        payable_amount_cents: Number(order.amount_total) - feeCents,
        currency: String(order.currency || 'usd').toLowerCase(),
        status: 'pending',
        metadata: { tenant_id: order.tenant_id, offer_id: order.offer_id },
      },
      { onConflict: 'billing_invoice_id,source_type,source_order_id,source_item_id' },
    );
    if (payable.error) throw new Error(payable.error.message);
    await db
      .from('tenant_orders')
      .update({ status: 'paid', updated_at: new Date().toISOString() })
      .eq('id', order.id)
      .in('status', ['pending', 'open', 'failed']);
    const { data: offer } = await db
      .from('tenant_offers')
      .select('access_config')
      .eq('id', order.offer_id)
      .maybeSingle();
    const accessConfig =
      offer?.access_config && typeof offer.access_config === 'object'
        ? (offer.access_config as Record<string, unknown>)
        : {};
    const planId =
      typeof accessConfig.community_plan_id === 'string' ? accessConfig.community_plan_id : null;
    if (planId && payload.customer_email) {
      const { data: user } = await db
        .from('profiles')
        .select('id')
        .ilike('email', payload.customer_email)
        .maybeSingle();
      if (user?.id) {
        let memberId: string | null = null;
        const existingMember = await db
          .from('community_members')
          .select('id')
          .eq('tenant_id', order.tenant_id)
          .eq('user_id', user.id)
          .maybeSingle();
        if (existingMember.error) throw new Error(existingMember.error.message);
        if (existingMember.data?.id) memberId = existingMember.data.id;
        else {
          const createdMember = await db
            .from('community_members')
            .insert({
              tenant_id: order.tenant_id,
              user_id: user.id,
              role: 'member',
              status: 'active',
            })
            .select('id')
            .single();
          if (createdMember.error) throw new Error(createdMember.error.message);
          memberId = createdMember.data.id;
        }
        const accessRow = {
          tenant_id: order.tenant_id,
          member_id: memberId,
          user_id: user.id,
          plan_id: planId,
          status: 'active',
          metadata: {
            billing_provider: payload.billing_provider || 'quickbooks',
            billing_invoice_id: job.billing_invoice_id,
            customer_email: payload.customer_email,
          },
          updated_at: new Date().toISOString(),
        };
        const priorAccess = await db
          .from('community_member_access')
          .select('id')
          .eq('tenant_id', order.tenant_id)
          .eq('user_id', user.id)
          .eq('plan_id', planId)
          .maybeSingle();
        if (priorAccess.error) throw new Error(priorAccess.error.message);
        const access = priorAccess.data?.id
          ? await db.from('community_member_access').update(accessRow).eq('id', priorAccess.data.id)
          : await db.from('community_member_access').insert(accessRow);
        if (access.error) throw new Error(access.error.message);
      }
    }
    return;
  }

  if (job.fulfillment_type === 'microcourse_purchase') {
    const { data: order, error: orderError } = await db
      .from('microcourse_orders')
      .select('*')
      .eq('id', payload.microcourse_order_id)
      .maybeSingle();
    if (orderError || !order)
      throw new Error(orderError?.message || 'Microcourse order was not found.');
    if (
      Number(order.retail_total_cents) !== Number(payload.amount_cents) ||
      order.user_id !== payload.user_id
    )
      throw new Error('Microcourse payment does not match its order snapshot.');
    const { data: items, error: itemsError } = await db
      .from('microcourse_order_items')
      .select('*')
      .eq('order_id', order.id);
    if (itemsError || !items?.length)
      throw new Error(itemsError?.message || 'Microcourse order items were not found.');
    for (const item of items) {
      const payable = await db.from('provider_payables').upsert(
        {
          billing_invoice_id: job.billing_invoice_id,
          source_type: 'microcourse',
          source_order_id: order.id,
          source_item_id: item.id,
          provider_id: item.provider_id,
          gross_amount_cents: Number(item.retail_price_cents),
          platform_fee_cents: Number(item.retail_price_cents) - Number(item.provider_cost_cents),
          payable_amount_cents: Number(item.provider_cost_cents),
          currency: String(order.currency || 'usd').toLowerCase(),
          status: 'pending',
          metadata: { microcourse_id: item.microcourse_id },
        },
        { onConflict: 'billing_invoice_id,source_type,source_order_id,source_item_id' },
      );
      if (payable.error) throw new Error(payable.error.message);
      const updated = await db
        .from('microcourse_order_items')
        .update({ transfer_status: 'pending', access_status: 'ready' })
        .eq('id', item.id);
      if (updated.error) throw new Error(updated.error.message);
    }
    const paid = await db
      .from('microcourse_orders')
      .update({
        status: 'access_ready',
        access_status: 'ready',
        paid_at: order.paid_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id)
      .in('status', ['awaiting_payment', 'paid', 'provider_transfer_pending', 'failed']);
    if (paid.error) throw new Error(paid.error.message);
    return;
  }

  if (job.fulfillment_type === 'donation_receipt') {
    const result = await db.from('donations').insert({
      donor_name: payload.donor_name,
      donor_email: payload.donor_email,
      amount: Number(payload.amount_cents || 0) / 100,
      currency: 'usd',
      payment_status: 'paid',
      is_recurring: Boolean(payload.recurring),
      recurring_frequency: payload.recurring ? 'monthly' : null,
      metadata: {
        billing_invoice_id: job.billing_invoice_id,
        provider: 'quickbooks',
        dedication: payload.dedication,
        in_honor_of: payload.in_honor_of,
      },
    });
    if (result.error) throw new Error(result.error.message);
    return;
  }

  if (job.fulfillment_type === 'testing_enforcement') {
    const result = await db
      .from('testing_enforcement')
      .update({
        fee_paid: true,
        paid_at: new Date().toISOString(),
        billing_provider: 'quickbooks',
        billing_invoice_id: job.billing_invoice_id,
      })
      .eq('id', payload.enforcement_id)
      .eq('email', payload.email)
      .eq('fee_paid', false);
    if (result.error) throw new Error(result.error.message);
    return;
  }

  if (job.fulfillment_type === 'testing_booking') {
    const reserved = await db.rpc('fulfill_paid_testing_booking', {
      p_invoice_id: job.billing_invoice_id,
    });
    if (reserved.error) throw new Error(reserved.error.message);
    const booking = reserved.data?.booking;
    if (!booking) throw new Error('Testing reservation was not returned.');
    const slot = await db
      .from('testing_slots')
      .select('start_time,end_time,location')
      .eq('id', booking.slot_id)
      .single();
    if (slot.error) throw new Error(slot.error.message);
    // Elevate-side notification (admin alert + Testing Center inbox email).
    // Both legs are deduplicated inside the helper, so this runs on every
    // fulfillment pass: a retry completes whichever leg failed instead of
    // the old shape — first pass or never — and the Testing Center learns
    // about every confirmed booking, not only the test-taker.
    await notifyAdminOfTestingBooking(db, job.billing_invoice_id, booking, slot.data);
    const appointment = testingAppointmentLabel(slot.data.start_time);
    const calendar = testingCalendarUrl({
      examName: booking.exam_name,
      confirmationCode: booking.confirmation_code,
      start: slot.data.start_time,
      end: slot.data.end_time,
      location: slot.data.location || TESTING_CENTER.address,
    });
    const confirmation = new URL('/testing/book', PLATFORM_DEFAULTS.siteUrl);
    confirmation.searchParams.set('invoice_id', job.billing_invoice_id);
    confirmation.searchParams.set('booking_token', String(payload.booking_token || ''));
    const escape = (value: unknown) =>
      String(value ?? '').replace(
        /[&<>"']/g,
        (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
      );
    if (booking.email) {
      const subject = `Exam Booking Confirmed — ${booking.confirmation_code} | Elevate Testing Center`;
      const priorConfirmation = await db
        .from('email_logs')
        .select('id')
        .eq('subject', subject)
        .eq('recipient_email', booking.email)
        .eq('status', 'accepted')
        .limit(1);
      if (priorConfirmation.error) throw new Error(priorConfirmation.error.message);
      if (!priorConfirmation.data?.length) {
        const sent = await sendEmail({
          to: booking.email,
          from: 'Elevate Testing Center <testing@elevateforhumanity.org>',
          subject,
          html: `<p>Hi ${escape(booking.first_name)}, your paid testing appointment for <strong>${escape(booking.exam_name)}</strong> is reserved.</p><p><strong>${escape(appointment)}</strong></p><p>Confirmation code: <strong>${escape(booking.confirmation_code)}</strong></p><p>Testing Center: ${escape(slot.data.location || TESTING_CENTER.address)}</p><p><a href="${escape(confirmation.href)}">View your private booking confirmation</a></p><p><a href="${escape(calendar)}">Add your reserved appointment to Google Calendar</a></p><p>Questions: ${escape(TESTING_CENTER.phone)}</p>`,
        });
        if (!sent.success) throw new Error(sent.error || 'Testing confirmation email failed.');
      }
    }
    return;
  }

  if (job.fulfillment_type === 'apprenticeship_deposit') {
    const email = String(payload.customer_email || '')
      .toLowerCase()
      .trim();
    const programSlug = String(payload.program_slug || '');
    if (!email || !programSlug)
      throw new Error('Apprenticeship deposit requires customer_email and program_slug.');

    const profile = await db
      .from('profiles')
      .select('id,full_name')
      .ilike('email', email)
      .maybeSingle();
    if (profile.error || !profile.data?.id)
      throw new Error(profile.error?.message || 'Apprentice profile was not found.');

    const program = await db
      .from('programs')
      .select('id,organization_id,tenant_id,title')
      .eq('slug', programSlug)
      .maybeSingle();
    if (program.error || !program.data?.id)
      throw new Error(program.error?.message || 'Apprenticeship program was not found.');

    const existing = await db
      .from('program_enrollments')
      .select('id,status,revoked_at')
      .eq('user_id', profile.data.id)
      .eq('program_id', program.data.id)
      .maybeSingle();
    if (existing.error) throw new Error(existing.error.message);
    if (existing.data && (existing.data.revoked_at || !['pending', 'checkout_pending', 'active'].includes(existing.data.status)))
      throw new Error('Existing enrollment requires authorized reactivation review.');

    const enrollmentValues = {
      user_id: profile.data.id,
      student_id: profile.data.id,
      program_id: program.data.id,
      program_slug: programSlug,
      email,
      full_name: profile.data.full_name || payload.customer_name || email,
      status: 'active',
      enrollment_state: 'enrolled',
      payment_status: 'paid',
      funding_source: 'self_pay',
      amount_paid_cents: Number(payload.amount_cents || 0),
      billing_provider: 'quickbooks',
      payment_provider: 'quickbooks',
      payment_reference: job.billing_invoice_id,
      organization_id: program.data.organization_id,
      tenant_id: program.data.tenant_id,
      enrolled_at: new Date().toISOString(),
      // A verified deposit is a successful payment and grants enrollment
      // access (same as activatePaidApplication): the approved-paid login
      // gate needs access_status + self_pay_application_verified_at
      // alongside access_granted_at, or the learner bounces to
      // /lms/access-pending after paying the deposit.
      access_status: 'active',
      access_granted_at: new Date().toISOString(),
      self_pay_application_verified_at: new Date().toISOString(),
      next_required_action: 'ONBOARDING',
      updated_at: new Date().toISOString(),
    };

    let enrollmentId = existing.data?.id as string | undefined;
    if (enrollmentId) {
      const updated = await db
        .from('program_enrollments')
        .update(enrollmentValues)
        .eq('id', enrollmentId);
      if (updated.error) throw new Error(updated.error.message);
    } else {
      const created = await db
        .from('program_enrollments')
        .insert(enrollmentValues)
        .select('id')
        .single();
      if (created.error || !created.data?.id)
        throw new Error(created.error?.message || 'Enrollment was not created.');
      enrollmentId = created.data.id;
    }

    const app = await db
      .from('applications')
      .update({
        status: 'approved',
        payment_status: 'paid',
        payment_provider: 'quickbooks',
        payment_amount_cents: Number(payload.amount_cents || 0),
        payment_received_at: new Date().toISOString(),
        enrollment_id: enrollmentId,
        user_id: profile.data.id,
        updated_at: new Date().toISOString(),
      })
      .ilike('email', email)
      .eq('program_slug', programSlug);
    if (app.error) throw new Error(app.error.message);

    const portal = await db
      .from('profiles')
      .update({
        enrollment_status: 'active',
        portal_type: 'apprentice',
        updated_at: new Date().toISOString(),
      })
      .eq('id', profile.data.id);
    if (portal.error) throw new Error(portal.error.message);
    await queueApprenticeshipWelcome(db, {
      enrollmentId: enrollmentId!, email,
      name: profile.data.full_name || 'Apprentice',
      programName: program.data.title || programSlug,
    });
    return;
  }

  if (job.fulfillment_type === 'program_enrollment') {
    if (!payload.student_id || !payload.enrollment_id || !job.billing_invoice_id ||
        !Number.isSafeInteger(Number(payload.amount_cents)) || Number(payload.amount_cents) <= 0)
      throw new Error('Incomplete paid program enrollment.');
    const schoolOrder = schoolInvoiceSnapshot(payload);
    const needsApplication = payload.full_application_required === true;
    const owned = (query: any) => {
      let scoped = query.eq('id', payload.enrollment_id).eq('student_id', payload.student_id)
        .eq('funding_source', 'self_pay').is('revoked_at', null).is('suspended_at', null)
        .is('cancelled_at', null).is('refunded_at', null).is('paused_at', null);
      if (payload.program_id) scoped = scoped.eq('program_id', payload.program_id);
      return scoped;
    };
    const result = await owned(db.from('program_enrollments')
      .update({
        status: schoolOrder ? 'pending' : 'active',
        payment_status: 'paid',
        enrollment_state: schoolOrder ? 'onboarding' : 'active',
        next_required_action: schoolOrder ? 'SCHOOL_REGISTRATION' : needsApplication ? 'FULL_APPLICATION' : 'ONBOARDING',
        amount_paid_cents: payload.amount_cents,
        ...initialTuitionPaymentSummary(payload.amount_cents, payload.total_tuition_cents),
        billing_provider: payload.billing_provider || 'quickbooks',
        payment_provider: payload.billing_provider || 'quickbooks',
        payment_reference: job.billing_invoice_id,
        updated_at: new Date().toISOString(),
      }))
      .in('status', ['pending', 'checkout_pending'])
      .eq('payment_status', 'pending')
      .select('id,payment_reference').maybeSingle();
    if (result.error) throw new Error(result.error.message);
    // A zero-row update can be a replay, a hold or the wrong learner. Only
    // resume downstream work for this exact invoice and enrollment.
    if (!result.data) {
      const prior = await owned(db.from('program_enrollments').select('id,payment_reference'))
        .eq('status', schoolOrder ? 'pending' : 'active')
        .eq('payment_status', 'paid').eq('payment_reference', job.billing_invoice_id)
        .eq('amount_paid_cents', payload.amount_cents).maybeSingle();
      if (prior.error || !prior.data) throw new Error('Paid enrollment delivery requires reconciliation.');
    }
    if (schoolOrder) await recordSchoolInvoiceOrder(db, job.billing_invoice_id, payload);
    if (!schoolOrder) {
      // Verified QuickBooks payment on a self-pay enrollment: the student is
      // fully enrolled at payment. A still-outstanding full application is a
      // follow-up (next_required_action above), never an enrollment blocker,
      // so stamp the approved-paid gate fields here too — otherwise the
      // learner is bounced to /lms/access-pending after paying.
      // grantPaidEnrollmentAccess only grants when the row would then pass
      // the gate (self-pay + paid + reference); school orders above stay
      // pending for their own registration flow. When the student later
      // submits the full application, activatePaidApplication links it and
      // activates installments against this same enrollment + invoice.
      if (!await grantPaidEnrollmentAccess(db, payload.enrollment_id, job.billing_invoice_id))
        throw new Error('Paid program access could not be confirmed.');
      await queuePaidProgramWelcome(db, payload.enrollment_id);
    }
    await notifyAdminOfStudentPayment(db, job.billing_invoice_id, payload);
    if (schoolOrder) {
      const { sendSchoolRegistrationEmail } =
        await import('@/lib/billing/school-registration-email');
      await sendSchoolRegistrationEmail(db, job.billing_invoice_id, payload);
    }
    return;
  }

  if (job.fulfillment_type === 'store_order') {
    const completed = await db.rpc('complete_paid_store_order', {
      p_billing_invoice_id: job.billing_invoice_id,
      p_order_id: payload.store_order_id,
    });
    if (!completed.error && completed.data === null)
      throw new Error('Payment received. Resolve the Store order fulfillment hold and retry delivery.');
    if (completed.error || !completed.data || completed.data !== payload.store_order_id)
      throw new Error(completed.error?.message || 'Store order completion could not be verified.');
    // Receipt email (guest or account buyer), sent exactly once.
    const { sendStoreOrderReceipt } = await import('@/lib/store/order-receipt');
    await sendStoreOrderReceipt(db, payload.store_order_id);
    return;
  }

  if (job.fulfillment_type === 'store_subscription_renewal') {
    if (!job.paid_at || !Number.isFinite(Date.parse(job.paid_at))) {
      throw new Error('Verified payment timestamp is required for subscription delivery');
    }
    // Renewal of a subscription cart item: re-grant the product entitlement
    // for the newly paid period. Guest buyers have no account entitlement;
    // their schedule + invoice remain the record.
    if (payload.user_id && payload.product_id) {
      const now = new Date().toISOString();
      const values = {
        name: payload.name || payload.slug || 'Store subscription',
        description: `Store subscription renewal: ${payload.name || payload.slug || payload.product_id}`,
        status: 'active',
        entitlement_type: 'subscription',
        granted_at: now,
        billing_provider: payload.billing_provider || 'quickbooks',
        provider_payment_id: job.billing_invoice_id,
        updated_at: now,
      };
      const existing = await db.from('user_entitlements').select('id,status,revoked_at')
        .eq('user_id', payload.user_id).eq('product_id', payload.product_id).limit(1).maybeSingle();
      if (existing.error) throw new Error(existing.error.message);
      if (existing.data?.revoked_at || existing.data?.status === 'revoked')
        throw new Error('Revoked store access requires staff review');
      const saved = existing.data?.id
        ? await db.from('user_entitlements').update(values).eq('id', existing.data.id)
        : await db.from('user_entitlements').insert({ user_id: payload.user_id, product_id: payload.product_id, ...values });
      if (saved.error) throw new Error(saved.error.message);
    }
    // Invicta plan renewals also extend the buyer's app subscription and
    // grant the new month's credit allowance, keyed by this renewal
    // invoice so a retried delivery never extends or grants twice.
    if (payload.user_id && typeof payload.slug === 'string' && payload.slug.startsWith('invicta-')) {
      const { getInvictaPlan } = await import('@/lib/invicta/plans');
      const { activateInvictaSubscription } = await import('@/lib/invicta/fulfillment');
      const plan = await getInvictaPlan(db, payload.slug);
      if (plan) {
        await activateInvictaSubscription(db, {
          userId: payload.user_id,
          planSlug: plan.slug,
          periodStart: new Date(job.paid_at),
          fulfillmentKey: `invicta-renewal:${job.billing_invoice_id}`,
        });
      }
    }
    return;
  }

  if (job.fulfillment_type === 'website_domain_purchase') {
    const { checkDomainPurchase, buyDomain } = await import('@/lib/domainee/client');
    const { data: row, error } = await db
      .from('website_domains')
      .select(
        'id,website_id,user_id,hostname,status,retail_cents,origin_url,customer_reference,metadata',
      )
      .eq('id', payload.domain_record_id)
      .eq('user_id', payload.user_id)
      .maybeSingle();
    if (error || !row) throw new Error(error?.message || 'Domain purchase record was not found.');
    if (row.status === 'active' || row.status === 'processing') return;
    if (Number(row.retail_cents) !== Number(payload.amount_cents))
      throw new Error('Domain invoice does not match the order amount.');
    const quote = await checkDomainPurchase(row.hostname);
    if (!quote.available) {
      await db
        .from('website_domains')
        .update({
          status: 'failed',
          payment_status: 'paid_refund_required',
          error: 'Domain became unavailable after payment.',
        })
        .eq('id', row.id);
      throw new Error('Domain became unavailable after payment; refund review is required.');
    }
    if (quote.pricing.totalCents > Number(row.retail_cents)) {
      await db
        .from('website_domains')
        .update({
          status: 'failed',
          payment_status: 'paid_refund_required',
          provider_cost_cents: quote.pricing.totalCents,
          error: 'Registrar cost exceeds collected amount.',
        })
        .eq('id', row.id);
      throw new Error('Registrar cost changed after payment; refund review is required.');
    }
    const registrant = row.metadata?.registrant;
    const years = Number(row.metadata?.years || 1);
    if (!registrant || !row.origin_url)
      throw new Error('Domain registrant or origin data is missing.');
    await db
      .from('website_domains')
      .update({
        status: 'processing',
        payment_status: 'paid',
        provider_cost_cents: quote.pricing.totalCents,
      })
      .eq('id', row.id);
    const result = await buyDomain(row.hostname, years, registrant, {
      originUrl: row.origin_url,
      customerReference: row.customer_reference || `elevate-${row.user_id}-${row.website_id}`,
      idempotencyKey: `billing-invoice-${job.billing_invoice_id}`,
    });
    const purchase = result.purchase;
    const saved = await db
      .from('website_domains')
      .update({
        domainee_domain_id: purchase.connectedDomainId || null,
        domainee_purchase_id: purchase.id,
        status: purchase.status === 'completed' ? 'active' : 'processing',
        payment_status: 'paid',
        provider_cost_cents: purchase.totalCents,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id);
    if (saved.error) throw new Error(saved.error.message);
    return;
  }

  if (job.fulfillment_type === 'individual_app_subscription') {
    if (!job.paid_at || !Number.isFinite(Date.parse(job.paid_at))) {
      throw new Error('Verified payment timestamp is required for subscription delivery');
    }
    const result = await db.rpc('apply_paid_individual_app_subscription', {
      p_invoice_id: job.billing_invoice_id,
    });
    if (result.error) throw new Error(result.error.message);
    return;
  }

  if (job.fulfillment_type === 'course_builder_subscription') {
    if (!job.paid_at || !Number.isFinite(Date.parse(job.paid_at))) {
      throw new Error('Verified payment timestamp is required for subscription delivery');
    }
    // Provisions the buyer's personal workspace and grants its course_builder
    // entitlement atomically; exactly-once per invoice via the delivery
    // ledger inside the function.
    const result = await db.rpc('apply_paid_course_builder_subscription', {
      p_invoice_id: job.billing_invoice_id,
    });
    if (result.error) throw new Error(result.error.message);
    return;
  }

  if (job.fulfillment_type === 'platform_subscription') {
    if (!job.paid_at || !Number.isFinite(Date.parse(job.paid_at))) {
      throw new Error('Verified payment timestamp is required for subscription delivery');
    }
    const now = new Date(job.paid_at);
    const interval = payload.billing_interval as BillingInterval;
    const periodEnd =
      nextInvoiceDate(
        now.toISOString().slice(0, 10),
        interval === 'annual' ? 'annual' : 'monthly',
      ) + now.toISOString().slice(10);
    const result = await fulfillPlatformSaasSubscription(db, {
      user_id: payload.user_id || '',
      delivery_key: `invoice:${job.billing_invoice_id}`,
      tenant_id: payload.tenant_id,
      billing_organization_id: payload.organization_id,
      customer_email: payload.customer_email || job.customer_email,
      plan_id: payload.plan_id as BasePlanId,
      billing_interval: interval,
      addon_slugs: (payload.addon_codes || []).join(','),
      billing_provider: payload.billing_provider || 'quickbooks',
      provider_subscription_id: payload.provider_subscription_id ??
        (payload.billing_provider === 'paypal' ? null : `schedule:${payload.organization_id}:platform-subscription`),
      current_period_start: now.toISOString(),
      current_period_end: periodEnd,
    });
    if (!result.ok) throw new Error(result.error || 'Platform subscription delivery failed');
    // Per-user usage ledger: record the access grant for the plan and each
    // add-on so payers with zero usage are distinguishable from buyers who
    // actually reached the product. Best-effort — telemetry never fails
    // a completed delivery.
    const { recordStoreUsageEvent } = await import('@/lib/store/usage-tracking');
    const addonKeys = (payload.addon_codes || []).filter(Boolean);
    for (const productKey of [payload.plan_id, ...addonKeys]) {
      if (typeof productKey !== 'string' || !productKey) continue;
      await recordStoreUsageEvent(db, {
        userId: payload.user_id || null,
        organizationId: payload.organization_id || null,
        productKey,
        eventType: 'access',
        source: 'platform_subscription_fulfillment',
        metadata: { billing_invoice_id: job.billing_invoice_id, billing_interval: interval },
      });
    }
    return;
  }

  if (job.fulfillment_type === 'host_shop_subscription') {
    const now = new Date().toISOString();
    const result = await db
      .from('host_shop_partnerships')
      .update({
        partner_tier: payload.tier,
        subscription_status: 'active',
        status: 'active',
        portal_access_enabled: true,
        billing_provider: payload.billing_provider || 'quickbooks',
        provider_subscription_id: payload.provider_subscription_id ??
          (payload.billing_provider === 'paypal' ? null : `schedule:partner:${payload.partner_id}:host-shop-subscription`),
        updated_at: now,
      })
      .eq('id', payload.partnership_id);
    if (result.error) throw new Error(result.error.message);
    return;
  }

  if (job.fulfillment_type === 'implementation_package' || job.fulfillment_type === 'implementation_installment') {
    if (
      job.fulfillment_type !== 'implementation_package' ||
      payload.payment_choice !== 'full' ||
      Number(payload.amount_cents) !== Number(payload.package_total_cents)
    ) {
      throw new Error('Full payment is required before implementation fulfillment.');
    }
    const result = await db.rpc('settle_paid_implementation_order', {
      p_billing_invoice_id: job.billing_invoice_id,
    });
    if (result.error || result.data !== payload.implementation_order_id)
      throw new Error(result.error?.message || 'Implementation payment settlement could not be verified.');
    return;
  }

  if (job.fulfillment_type === 'meri_gold_round_product') {
    const { data, error } = await db.from('meri_gold_round_orders').upsert({
      reference_id: payload.reference_id,
      billing_invoice_id: job.billing_invoice_id,
      customer_email: job.customer_email || payload.buyer_email,
      shipping_address: payload.shipping_address,
      quantity: Number(payload.quantity),
      amount_cents: Number(payload.amount_cents),
      provider_order_id: payload.provider_session_id,
      provider_payment_id: payload.provider_payment_id,
      status: 'paid',
      paid_at: job.paid_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: 'reference_id' }).select('reference_id').maybeSingle();
    if (error || !data) throw new Error(error?.message || 'Meri-Go-Round order receipt could not be saved.');
    return;
  }

  if (
    job.fulfillment_type === 'prestige_room_booking' ||
    job.fulfillment_type === 'prestige_service_appointment'
  ) {
    // Prestige Elevation Hub bookings confirm their own rows; the booking
    // id and kind ride in the fulfillment payload set at checkout.
    const { confirmHubBooking } = await import('@/lib/prestige-elevation/fulfillment');
    await confirmHubBooking(db, payload);
    return;
  }

  if (job.fulfillment_type === 'partner_certification_enrollment') {
    // Partner (program-holder) certification enrollments reconcile through
    // the same canonical dispatcher as every other QuickBooks invoice
    // (payout unification, Dec 13, 2026). Activation is shared with the
    // legacy partner-workflows handler so the row changes in exactly one way.
    const { activatePartnerLmsEnrollment } = await import(
      '@/lib/partner-workflows/activate-partner-enrollment'
    );
    const { providerId, studentId } = await activatePartnerLmsEnrollment(
      db,
      String(payload.enrollmentId || ''),
    );
    await db.functions.invoke('send-partner-welcome-email', {
      body: {
        enrollment_id: payload.enrollmentId,
        provider_id: providerId,
        student_id: studentId,
      },
    });
    return;
  }

  throw new Error(`Unsupported billing fulfillment type: ${job.fulfillment_type}`);
}

