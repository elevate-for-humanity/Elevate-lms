import 'server-only';
import { logger } from '@/lib/logger';
import type { SupabaseClient } from '@/lib/supabase';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { quickBooksPaymentHref } from '@/lib/store/customer-billing';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';
import { paidInvoiceMatchesProgram } from '@/lib/programs/paid-intake-policy.mjs';

/**
 * Application payment evidence and payment-link creation for the approval
 * pipeline (lib/enrollment/approve.ts).
 *
 * Billing on this platform is QuickBooks + PayPal ONLY (owner rule,
 * 2026-11-23). There is no retired-provider rail: no live checkout creates a legacy
 * session, so the approval gate must never look for one. Paid evidence is a
 * paid `billing_invoices` row on the QuickBooks/PayPal rails — the same rows
 * the store checkout (apps/marketing/app/api/store/cart-checkout) and the
 * program enrollment checkout (apps/marketing/app/api/programs/enroll/checkout)
 * create — and a missing payment for a self-pay applicant is answered by
 * creating a QuickBooks invoice and returning its payment link, never by
 * dead-ending the approval.
 */

/** Funding values that are NOT self-pay: these applicants are never asked for a deposit. */
export const NON_SELF_PAY_FUNDING = [
  'wioa',
  'wrg',
  'workone',
  'workforce',
  'employer',
  'agency',
  'grant',
  'scholarship',
  'dol',
  'jri',
  'apprenticeship',
  'unsure',
] as const;

export function isFundedFundingType(fundingType: unknown): boolean {
  const value = String(fundingType ?? '').toLowerCase();
  if (!value) return false;
  return NON_SELF_PAY_FUNDING.some((funded) => value.includes(funded));
}

export interface ApplicationProgramRow {
  id: string;
  slug: string;
  title?: string | null;
  price?: number | string | null;
  tuition?: number | string | null;
  total_cost?: number | string | null;
  is_free?: boolean | null;
  is_apprenticeship?: boolean | null;
}

export function programTuitionCents(program: ApplicationProgramRow): number {
  const dollars = Number(program.price ?? program.tuition ?? program.total_cost ?? 0);
  return Number.isFinite(dollars) ? Math.round(dollars * 100) : 0;
}

/** The initial amount a self-pay applicant is asked to pay for this program. */
export function applicationInitialPaymentCents(program: ApplicationProgramRow): number {
  if (program.is_free === true) return 0;
  return getInitialProgramInvoiceCents(program.slug, programTuitionCents(program));
}

interface BillingInvoiceRow {
  id: string;
  provider?: string | null;
  status?: string | null;
  total_cents?: number | null;
  paid_at?: string | null;
  customer_email?: string | null;
  fulfillment_type?: string | null;
  fulfillment_payload?: Record<string, unknown> | null;
}

const PAID_BILLING_PROVIDERS = new Set(['quickbooks', 'paypal']);

function isPaidBillingInvoice(row: BillingInvoiceRow | null | undefined): row is BillingInvoiceRow {
  return Boolean(
    row &&
      PAID_BILLING_PROVIDERS.has(String(row.provider ?? '').toLowerCase()) &&
      row.status === 'paid' &&
      row.paid_at &&
      Number.isFinite(Date.parse(String(row.paid_at))) &&
      Number(row.total_cents) > 0,
  );
}

/**
 * Find verified payment evidence for an application on the QuickBooks/PayPal
 * rails. An invoice counts when it is paid and it either names this
 * application in its fulfillment payload or matches the applicant + program
 * under the same rule the application submit route uses
 * (paidInvoiceMatchesProgram).
 */
export async function findPaidApplicationInvoice(
  db: SupabaseClient,
  input: { applicationId: string; email: string; program: ApplicationProgramRow },
): Promise<BillingInvoiceRow | null> {
  const email = input.email.trim().toLowerCase();
  if (!email) return null;

  const byApplication = await db
    .from('billing_invoices')
    .select('id,provider,status,total_cents,paid_at,customer_email,fulfillment_type,fulfillment_payload')
    .eq('fulfillment_payload->>application_id', input.applicationId)
    .eq('status', 'paid')
    .limit(5);
  if (byApplication.error) {
    throw new Error(`Payment verification is temporarily unavailable: ${byApplication.error.message}`);
  }
  const direct = (byApplication.data ?? []).find(
    (row: BillingInvoiceRow) =>
      isPaidBillingInvoice(row) &&
      String(row.customer_email ?? '').trim().toLowerCase() === email,
  );
  if (direct) return direct;

  const byEmail = await db
    .from('billing_invoices')
    .select('id,provider,status,total_cents,paid_at,customer_email,fulfillment_type,fulfillment_payload')
    .eq('customer_email', email)
    .eq('status', 'paid')
    .order('paid_at', { ascending: false })
    .limit(20);
  if (byEmail.error) {
    throw new Error(`Payment verification is temporarily unavailable: ${byEmail.error.message}`);
  }
  return (
    (byEmail.data ?? []).find(
      (row: BillingInvoiceRow) =>
        isPaidBillingInvoice(row) && paidInvoiceMatchesProgram(row, input.program, email),
    ) ?? null
  );
}

export interface ApplicationPaymentLink {
  provider: 'quickbooks';
  providerInvoiceId: string;
  paymentUrl: string;
  totalCents: number;
}

/**
 * Create (or reuse, via the provider's idempotency key) the QuickBooks
 * invoice a self-pay applicant pays before enrollment, and return its
 * payment link. Returns null when the program asks for no initial payment
 * (free program / zero tuition), so the caller can approve without a link.
 */
export async function createApplicationPaymentLink(
  db: SupabaseClient,
  input: {
    applicationId: string;
    applicantName: string;
    email: string;
    program: ApplicationProgramRow;
  },
): Promise<ApplicationPaymentLink | null> {
  const amountCents = applicationInitialPaymentCents(input.program);
  if (amountCents <= 0) return null;

  const tuitionCents = programTuitionCents(input.program);
  const programName = input.program.title || input.program.slug;
  const invoice = await createQuickBooksBillingProvider(db).createManualInvoice({
    idempotencyKey: `application:${input.applicationId}`,
    customer: {
      externalKey: `application:${input.applicationId}`,
      displayName: input.applicantName || input.email,
      email: input.email,
    },
    lines: [
      {
        canonicalKey: `program-${input.program.slug}`,
        name: programName,
        description: `Enrollment payment for ${programName} (application ${input.applicationId}).`,
        quantity: 1,
        unitAmountCents: amountCents,
      },
    ],
    dueDate: new Date().toISOString().slice(0, 10),
    memo: `Program enrollment payment for application ${input.applicationId}.`,
    fulfillment: {
      type: 'program_enrollment',
      payload: {
        application_id: input.applicationId,
        program_id: input.program.id,
        program_slug: input.program.slug,
        amount_cents: amountCents,
        required_amount_cents: amountCents,
        total_tuition_cents: tuitionCents,
      },
    },
  });

  const paymentUrl = quickBooksPaymentHref(invoice.paymentUrl);
  if (!paymentUrl) {
    throw new Error('QuickBooks created the invoice but online payment links are not enabled.');
  }
  logger.info('[application-payment] QuickBooks payment link created for application', {
    applicationId: input.applicationId,
    providerInvoiceId: invoice.providerInvoiceId,
    totalCents: invoice.totalCents,
  });
  return {
    provider: 'quickbooks',
    providerInvoiceId: invoice.providerInvoiceId,
    paymentUrl,
    totalCents: invoice.totalCents,
  };
}
