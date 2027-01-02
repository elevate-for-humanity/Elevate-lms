/**
 * The Invicta User Agreement — the product agreement a customer accepts
 * before a purchase, a subscription start, or a free trial starts.
 *
 * Acceptance is recorded through the canonical clickwrap writer
 * (lib/legal/recordAgreementAcceptance.ts) with agreement type
 * 'invicta_user_agreement' and this module's version, so every acceptance
 * carries who accepted, when, from where, and exactly which version.
 * Bump INVICTA_USER_AGREEMENT_VERSION whenever the text changes; prior
 * acceptances stay bound to the version they accepted.
 */

export const INVICTA_USER_AGREEMENT_TYPE = 'invicta_user_agreement';
export const INVICTA_USER_AGREEMENT_VERSION = '1.1';
export const INVICTA_USER_AGREEMENT_URL = '/legal/invicta-user-agreement';

export interface AgreementSection {
  heading: string;
  body: string[];
}

export const INVICTA_USER_AGREEMENT_SECTIONS: AgreementSection[] = [
  {
    heading: '1. The service',
    body: [
      'Invicta is an autonomous coding studio operated by Elevate for Humanity. Its agent team — PARIS, with ELLIE, LIZZY, and ZORA — builds, repairs, and ships software work you direct, inside your connected accounts and workspaces. Invicta works only through the connections and permissions you grant, and every job it runs is recorded in a run ledger you can inspect.',
    ],
  },
  {
    heading: '2. Your account and connections',
    body: [
      'You are responsible for your account, for the accounts you connect (such as GitHub or Supabase), and for having the right to grant Invicta access to them. You may disconnect a connected account at any time; disconnecting stops future work through that connection.',
    ],
  },
  {
    heading: '3. Subscriptions and recurring billing',
    body: [
      'Invicta plans are subscriptions that bill monthly until canceled. When you subscribe, you authorize us to bill you for the first month at checkout and to issue a renewal invoice for each following month your subscription stays active. Renewal invoices are issued through QuickBooks (or PayPal where that option is offered); your access for a new period activates when that period\u2019s payment is verified. If a renewal payment is not received, your subscription enters the standard reminder, grace, and suspension sequence and paid access pauses until payment is verified.',
      'You may cancel at any time from your billing page. Cancellation stops future renewals; it does not refund amounts already paid (see the Invicta Refund Policy).',
    ],
  },
  {
    heading: '4. Credits',
    body: [
      'Studio work is metered in credits. A standard autonomous job costs 2 credits; other operations may cost more or less as shown in the product. Each paid plan includes a monthly credit allowance, granted to your credit wallet when your subscription payment is verified, and additional credit packs may be purchased at any time.',
      'Every credit movement — grants, purchases, and spending — is written to your credit ledger, and your balance is the ledger-backed wallet balance. Credits have no cash value, are not transferable, and cannot be redeemed for money. Purchased credits do not expire while your account remains open.',
    ],
  },
  {
    heading: '5. Free trial',
    body: [
      'New accounts may start one free trial. The trial includes a grant of 20 build credits and 5 Browser work credits, held in two separate purses and recorded in the credit ledger, and it runs for up to 14 days: whichever runs out first — the trial credits or the 14 days — ends the trial. No card is required to start a trial. When the trial ends, access to studio work stops unless you hold a paid subscription or a positive balance of purchased credits; if you hold purchased credits, you keep working pay-as-you-go until that balance reaches zero, and you may add credits at any time to keep working without a subscription. Trial credits do not carry into a paid plan.',
    ],
  },
  {
    heading: '6. Payments and refunds',
    body: [
      'If we fail it, you don’t pay for it. When a job fails because of Invicta — our systems, our crew, our error — the credits for that job go back to your ledger, and money paid for a purchase we failed to deliver is refunded to your original payment method, as stated in the Invicta Refund Policy, which is part of this agreement. Duplicate or erroneous charges are always refunded, and so is anything the law requires us to refund. What we do not refund is a change of mind: a purchase is not refundable because you did not use the service, or used only part of a plan or credit balance.',
    ],
  },
  {
    heading: '7. Your work and your code',
    body: [
      'What Invicta produces inside your connected accounts belongs to you, subject to the rights of the connected services and any third-party licenses that apply to your own repositories and dependencies. You are responsible for reviewing work before you rely on it, and for your own backups of anything outside the connections you granted.',
    ],
  },
  {
    heading: '8. Acceptable use',
    body: [
      'You may not use Invicta to violate the law, to infringe another person\u2019s rights, or to attack systems you do not own or have permission to test. We may suspend access for abuse, with the reason recorded on your account.',
    ],
  },
  {
    heading: '9. Availability and changes',
    body: [
      'Invicta runs on metered infrastructure and is provided as-is, without a promise of uninterrupted availability. We may change prices, credit costs, or plan contents for future billing periods; changes never alter a period you have already paid for. If we change this agreement, the new version applies from your next purchase, renewal, or trial action, and the version you accepted is kept on your acceptance record.',
    ],
  },
  {
    heading: '10. Liability',
    body: [
      'To the fullest extent the law allows, our liability for any claim arising from Invicta is limited to the amounts you paid us for Invicta in the twelve months before the claim. Nothing in this agreement limits liability that cannot be limited by law.',
    ],
  },
];
