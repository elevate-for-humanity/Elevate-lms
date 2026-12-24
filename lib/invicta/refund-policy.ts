/**
 * The Invicta Refund Policy — Elizabeth's direction: Invicta purchases are
 * non-refundable. The text below is kept truthful to the machinery that
 * actually exists: the store refund engine (lib/store/store-refund.ts)
 * supports a buyer refund REQUEST that an administrator may approve, with
 * the refund then issued through the original payment provider (PayPal
 * capture refund or QuickBooks RefundReceipt) and the outcome recorded on
 * the order. The policy therefore promises exactly three exceptions and
 * no more: what the law requires, duplicate/erroneous charges, and
 * company-approved discretionary refunds through that request process.
 */

export const INVICTA_REFUND_POLICY_VERSION = '1.0';
export const INVICTA_REFUND_POLICY_URL = '/legal/invicta-refund-policy';

/** One-line disclosure shown at purchase time, next to the buy action. */
export const INVICTA_PURCHASE_DISCLOSURE =
  'All Invicta purchases are non-refundable. By purchasing you agree to the Invicta User Agreement and the Invicta Refund Policy.';

export interface PolicySection {
  heading: string;
  body: string[];
}

export const INVICTA_REFUND_POLICY_SECTIONS: PolicySection[] = [
  {
    heading: 'All sales are final',
    body: [
      'Invicta subscriptions, credit packs, and every other Invicta digital purchase are non-refundable. When a payment is verified, the subscription period, credit grant, or digital good is delivered to your account immediately, and the purchase cannot be reversed because you changed your mind, did not use the service, or used only part of a subscription period or credit balance.',
    ],
  },
  {
    heading: 'Canceling a subscription',
    body: [
      'You may cancel a subscription at any time from your billing page. Cancellation stops the next renewal; it does not refund the current period, and your access continues to the end of the period you already paid for.',
    ],
  },
  {
    heading: 'Credits',
    body: [
      'Credits are non-refundable, have no cash value, and cannot be exchanged, transferred, or redeemed for money — including unused credits and credits granted with a plan or trial.',
    ],
  },
  {
    heading: 'The only exceptions',
    body: [
      'We refund a purchase only when: (1) the law requires a refund; (2) the charge was a duplicate or was made in error by our systems; or (3) we approve a refund at our sole discretion after a refund request. There are no other exceptions.',
      'To request a refund under exception (3), use the refund request on your order. A request is reviewed by our team; if it is approved, the refund is issued to your original payment method through the payment provider and recorded on your order. A submitted request is not an approval, and an approved request that the payment provider cannot complete is recorded as failed — never as refunded — and stays open for retry.',
    ],
  },
  {
    heading: 'Free trial',
    body: [
      'The free trial is free. No charge is made for starting or ending a trial, and nothing about the trial creates a refund right.',
    ],
  },
];
