import 'server-only';
import { createQuickBooksBillingProvider } from '@/lib/billing/providers/quickbooks';
import { CleaningError, CLEANING_SITE } from './server';

/**
 * Issue a QuickBooks invoice for a cleaning membership or job.
 *
 * No eligible-provider or marketplace-readiness pre-block: signup/booking
 * must be reachable, and an invoice by itself grants nothing — membership
 * benefits activate only in cleaning_activate_membership on a verified paid
 * invoice, and a paid job with no eligible provider still lands with the
 * operator via the cleaning outbox. If QuickBooks itself cannot issue the
 * invoice, that failure surfaces honestly and nothing is activated.
 */
export async function cleaningInvoice(db: any, input: {
  key: string; email: string; name: string; amount: number; type: 'cleaning_membership'|'cleaning_job'; recordId: string;
}) {
  const result = await createQuickBooksBillingProvider(db).createManualInvoice({
    idempotencyKey:input.key, customer:{ externalKey:`cleaning:${input.email}`,displayName:input.name,email:input.email },
    lines:[{ canonicalKey:input.type==='cleaning_membership'?'platinum-cleaning-membership':'platinum-cleaning-service',
      name:input.type==='cleaning_membership'?'Platinum Cleaning Membership':'2Exclusive Cleaning Service',
      description:input.type==='cleaning_membership'?'One month. Cleaning separate. 10% eligible discount, $50 monthly cap. Pause or cancel future invoices online. Benefits begin after payment is verified.':`Cleaning job ${input.recordId}; agreed scope and schedule shown in your booking.`,
      quantity:1,unitAmountCents:input.amount }],
    dueDate:new Date().toISOString().slice(0,10),
    fulfillment:{type:input.type,payload:{ website_id:CLEANING_SITE,[input.type==='cleaning_membership'?'membership_id':'job_id']:input.recordId }},
  });
  if (!result.paymentUrl || !result.paymentUrl.startsWith('https://')) throw new CleaningError('The invoice payment link is unavailable. Contact 2Exclusive before retrying.',503);
  return { checkoutUrl:result.paymentUrl };
}
