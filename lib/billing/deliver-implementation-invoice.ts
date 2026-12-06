import { createHash } from 'node:crypto';
import { loadQuickBooksConfig, quickBooksRequest } from '@/lib/integrations/quickbooks-client';

type InstallmentSchedule = {
  id: string;
  customer_external_key: string;
  customer_email: string;
  next_invoice_date: string;
  fulfillment_payload: { implementation_order_id?: string };
};

/** A provider-verified receipt makes delivery retryable before the schedule advances. */
export async function deliverImplementationInvoice(db: any, schedule: InstallmentSchedule, providerId: string, amountCents: number) {
  const recipient = schedule.customer_email.trim().toLowerCase();
  const orderId = schedule.fulfillment_payload.implementation_order_id;
  if (!recipient || !providerId || !orderId || schedule.customer_external_key !== 'implementation:' + recipient)
    throw new Error('The implementation installment identity could not be verified.');
  const { data: order, error } = await db.from('implementation_orders')
    .select('customer_email,status,amount_paid_cents,installment_amount_cents,billing_provider')
    .eq('id', orderId).maybeSingle();
  if (error || order?.billing_provider !== 'quickbooks' || !['deposit_paid', 'paid_in_full'].includes(order.status) ||
      order.customer_email?.trim().toLowerCase() !== recipient || !(order.amount_paid_cents > 0) ||
      order.installment_amount_cents !== amountCents)
    throw new Error('The paid implementation order does not match the installment.');
  const config = await loadQuickBooksConfig(db);
  const invoicePath = 'invoice/' + encodeURIComponent(providerId);
  const { Invoice: invoice } = await quickBooksRequest(db, config, invoicePath);
  const invoiceKey = `schedule:${schedule.id}:${schedule.next_invoice_date}`;
  if (invoice?.Id !== providerId || invoice.BillEmail?.Address?.trim().toLowerCase() !== recipient ||
      !invoice.PrivateNote?.endsWith('| key=' + invoiceKey) || Math.round(invoice.TotalAmt * 100) !== amountCents ||
      typeof invoice.Balance !== 'number' || invoice.Balance < 0 || invoice.TxnStatus === 'Voided')
    throw new Error('QuickBooks installment, buyer or amount could not be verified.');
  if (invoice.Balance === 0 || invoice.EmailStatus === 'EmailSent') return;
  if (order.status !== 'deposit_paid') throw new Error('A completed order still has an unpaid installment; review is required.');
  const requestId = createHash('sha256').update('send-installment:' + invoiceKey).digest('hex').slice(0, 50);
  const sent = await quickBooksRequest(db, config,
    `${invoicePath}/send?sendTo=${encodeURIComponent(recipient)}&requestid=${requestId}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: '' });
  if (sent.Invoice?.Id !== providerId || sent.Invoice?.EmailStatus !== 'EmailSent')
    throw new Error('QuickBooks has not confirmed delivery of the installment invoice.');
}
