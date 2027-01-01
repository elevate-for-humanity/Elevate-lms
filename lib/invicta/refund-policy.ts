/**
 * The Invicta Refund Policy — Elizabeth's law is fault-based: "If we
 * fail it, you don't pay for it." The text below states that law in
 * her own words (the same words the pricing page's refund FAQ already
 * carries) and stays truthful to the machinery that actually exists:
 * the store refund engine (lib/store/store-refund.ts) supports a buyer
 * refund REQUEST, with an approved refund issued through the original
 * payment provider (PayPal capture refund or QuickBooks RefundReceipt)
 * and the outcome recorded on the order.
 *
 * Version 1.1 (Dec 30, 2026): the v1.0 blanket "non-refundable" text
 * contradicted the owner's fault-based law and was replaced. Per the
 * User Agreement's change rule, v1.1 applies from the next purchase,
 * renewal, or trial action; prior acceptances stay bound to v1.0.
 */

export const INVICTA_REFUND_POLICY_VERSION = '1.1';
export const INVICTA_REFUND_POLICY_URL = '/legal/invicta-refund-policy';

/** One-line disclosure shown at purchase time, next to the buy action. */
export const INVICTA_PURCHASE_DISCLOSURE =
  'If we fail it, you don\u2019t pay for it: when a job fails because of Invicta, its credits go back to your ledger, and money paid for a purchase we failed to deliver is refunded to your original payment method. By purchasing you agree to the Invicta User Agreement and the Invicta Refund Policy.';

export interface PolicySection {
  heading: string;
  body: string[];
}

export const INVICTA_REFUND_POLICY_SECTIONS: PolicySection[] = [
  {
    heading: 'If we fail it, you don\u2019t pay for it',
    body: [
      'If we fail it, you don\u2019t pay for it. When a job fails because of Invicta \u2014 our systems, our crew, our error \u2014 the credits for that job go back to your ledger, and money paid for a purchase we failed to deliver is refunded to your original payment method. Duplicate or erroneous charges are always refunded, and so is anything the law requires us to refund. What we do not refund is a change of mind: a purchase is not refundable because you did not use the service, or used only part of a plan or credit balance. You can cancel any time \u2014 cancellation stops the next renewal, and your access runs to the end of the period you already paid for.',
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
      'Credits have no cash value and cannot be exchanged, transferred, or redeemed for money \u2014 including unused credits and credits granted with a plan or trial. When a job fails because of Invicta, the credits that job spent go back to your ledger, as stated above.',
    ],
  },
  {
    heading: 'When we refund',
    body: [
      'We refund a purchase when: (1) the failure was ours \u2014 a job or purchase Invicta failed to deliver, refunded to your original payment method, with the job\u2019s credits restored to your ledger; (2) the charge was a duplicate or was made in error by our systems \u2014 always refunded; or (3) the law requires a refund.',
      'To request a refund, use the refund request on your order. An approved refund is issued to your original payment method through the payment provider and recorded on your order. A submitted request is not an approval, and an approved request that the payment provider cannot complete is recorded as failed \u2014 never as refunded \u2014 and stays open for retry.',
    ],
  },
  {
    heading: 'Free trial',
    body: [
      'The free trial is free. No charge is made for starting or ending a trial, and nothing about the trial creates a refund right.',
    ],
  },
];
