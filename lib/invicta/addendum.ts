/**
 * The Invicta User Agreement ADDENDUM — Grades, Credit Ceilings, and
 * Automatic Upgrades (Elizabeth Greene, Dec 24, 2026).
 *
 * This addendum is part of the Invicta User Agreement. A customer must
 * accept it — clickwrap, recorded with its version through the canonical
 * writer (lib/legal/recordAgreementAcceptance.ts) with agreement type
 * 'invicta_terms_addendum' — before a purchase or a free trial, exactly
 * like the agreement itself. No acceptance, no purchase, no trial.
 * Bump INVICTA_ADDENDUM_VERSION whenever the text changes; prior
 * acceptances stay bound to the version they accepted.
 *
 * The addendum DEFINES the grade terms against the existing plan catalog
 * (public.subscription_plans, seeded by
 * 20261223210000_invicta_commerce.sql). It does NOT rename any plan:
 *   Basic           = Invicta Personal (slug 'invicta-personal')
 *   Premium         = Invicta Pro      (slug 'invicta-pro')
 *   Enterprise Grade = Invicta Business (slug 'invicta-business')
 * Each grade's credit ceiling IS the plan's included monthly credit
 * allowance from that catalog (60 / 250 / 700 credits_monthly), and the
 * replay-retention windows cited below are the catalog's
 * replay_retention_days for those plans (30 days / 365 days / unlimited).
 */

export const INVICTA_ADDENDUM_TYPE = 'invicta_terms_addendum';
export const INVICTA_ADDENDUM_VERSION = '1.0';
export const INVICTA_ADDENDUM_URL = '/legal/invicta-terms-addendum';

export interface AgreementSection {
  heading: string;
  body: string[];
}

export interface InvictaGrade {
  /** The grade name the addendum defines. */
  grade: 'Basic' | 'Premium' | 'Enterprise Grade';
  /** The catalog plan slug this grade is defined against (plans.ts). */
  planSlug: string;
  /** The catalog plan's display name. */
  planName: string;
  /**
   * Credit ceiling for the grade: the plan's included monthly credits
   * (limits.credits_monthly in the subscription_plans catalog).
   */
  creditCeiling: number;
  /** The catalog plan's replay retention in days; null means unlimited. */
  replayRetentionDays: number | null;
  /** The grade a customer is automatically upgraded to, if any. */
  nextPlanSlug: string | null;
}

/** Grade map, keyed by the plan slugs exactly as plans.ts / the catalog define them. */
export const INVICTA_GRADES: Record<string, InvictaGrade> = {
  'invicta-personal': {
    grade: 'Basic',
    planSlug: 'invicta-personal',
    planName: 'Invicta Personal',
    creditCeiling: 60,
    replayRetentionDays: 30,
    nextPlanSlug: 'invicta-pro',
  },
  'invicta-pro': {
    grade: 'Premium',
    planSlug: 'invicta-pro',
    planName: 'Invicta Pro',
    creditCeiling: 250,
    replayRetentionDays: 365,
    nextPlanSlug: 'invicta-business',
  },
  'invicta-business': {
    grade: 'Enterprise Grade',
    planSlug: 'invicta-business',
    planName: 'Invicta Business',
    creditCeiling: 700,
    replayRetentionDays: null,
    nextPlanSlug: null,
  },
};

export function invictaGradeForPlan(planSlug: string): InvictaGrade | null {
  return INVICTA_GRADES[planSlug] ?? null;
}

/** One-line disclosure shown at purchase time, next to the buy action. */
export const INVICTA_ADDENDUM_PURCHASE_DISCLOSURE =
  'Invicta sites come in three grades — Basic, Premium, and Enterprise Grade. Each grade has a credit ceiling; if your credit use goes over your grade\u2019s ceiling you are automatically upgraded to the next grade at that grade\u2019s price, as described in the Invicta User Agreement Addendum. Business use requires Enterprise Grade.';

export const INVICTA_ADDENDUM_SECTIONS: AgreementSection[] = [
  {
    heading: '1. This addendum is part of your agreement',
    body: [
      'This Addendum is part of the Invicta User Agreement between you and Elevate for Humanity. You accept it the same way you accept the Invicta User Agreement — by checking the acceptance box before a purchase, a subscription start, or a free trial — and your acceptance is recorded with this addendum\u2019s version. If this addendum and the Invicta User Agreement ever conflict about grades, credit ceilings, automatic upgrades, business use, or lost work, this addendum controls on those subjects.',
    ],
  },
  {
    heading: '2. The three grades of site',
    body: [
      'Every Invicta site is one of three grades. The grades are names for the existing Invicta plans: the Basic grade is the Invicta Personal plan; the Premium grade is the Invicta Pro plan; and the Enterprise Grade is the Invicta Business plan. When this addendum, the product, or your billing refers to a grade, it means the plan named here, at that plan\u2019s price and with that plan\u2019s included features.',
      'Basic (Invicta Personal) includes 60 credits per month. Premium (Invicta Pro) includes 250 credits per month. Enterprise Grade (Invicta Business) includes 700 credits per month. Those included monthly credit amounts are also each grade\u2019s credit ceiling, as Section 3 explains.',
    ],
  },
  {
    heading: '3. Credit ceilings and automatic upgrade',
    body: [
      'Each grade has a credit ceiling equal to its included monthly credits: 60 credits for Basic, 250 credits for Premium, and 700 credits for Enterprise Grade. Your ceiling is measured by the credits you actually consume during your current subscription period, as recorded in your credit ledger.',
      'AUTOMATIC UPGRADE: if your credit consumption in a subscription period goes over your grade\u2019s ceiling, your subscription is AUTOMATICALLY UPGRADED to the next grade — Basic upgrades to Premium, and Premium upgrades to Enterprise Grade — without a further purchase, confirmation, or action by you. The upgrade takes effect when the ceiling is crossed: your plan, your grade\u2019s limits, and your credit allowance become the new grade\u2019s from that moment, and the new grade\u2019s full monthly credit allowance is granted to your credit wallet. The upgrade is recorded in your credit ledger, citing this addendum and its version.',
      'BILLING FOR AN AUTOMATIC UPGRADE: no charge is made at the moment of the upgrade, and nothing is charged for the part of the current period that has already passed. From your next renewal, your subscription bills at the new grade\u2019s price — the price of the plan named in Section 2 for that grade — and it continues at that grade and price until you change or cancel it under the Invicta User Agreement. By accepting this addendum you authorize that renewal billing at the upgraded grade\u2019s price. An automatic upgrade can happen once per grade step in a subscription period; if your consumption later goes over your new grade\u2019s ceiling in the same period, the same automatic upgrade applies again to the next grade.',
      'Enterprise Grade is the top grade. There is no higher grade and no automatic upgrade beyond it. If your consumption goes over the Enterprise Grade ceiling of 700 credits in a period, your subscription stays on Enterprise Grade and additional work continues by using credits you already hold or by purchasing additional credit packs, exactly as the Invicta User Agreement describes.',
      'The free trial is not a grade. The trial\u2019s credit allowance is below the Basic ceiling, trials are never automatically upgraded, and a trial never bills. When a trial ends, Section 5 applies.',
    ],
  },
  {
    heading: '4. Business use requires Enterprise Grade',
    body: [
      'Any business use of Invicta must be on an Enterprise Grade site. "Business use" means any use for or on behalf of a business, company, organization, client, employer, or trade — including building, repairing, or maintaining a site, application, or system that a business uses, sells, or offers to its customers, and any work you are paid to do for someone else.',
      'Basic and Premium sites are for personal, individual use only. If you use Invicta for a business purpose, you must hold an Enterprise Grade (Invicta Business) subscription for that work. Using a Basic or Premium site for business use is a breach of this addendum, and Elevate for Humanity may require an upgrade to Enterprise Grade, suspend the business use, or both. An automatic upgrade under Section 3 does not by itself make a lower grade a business-use site for any period before the upgrade takes effect.',
    ],
  },
  {
    heading: '5. Lost work: sites below Enterprise Grade are not protected',
    body: [
      'ELEVATE FOR HUMANITY IS NOT RESPONSIBLE FOR ANY WORK, CODE, CONTENT, DATA, RECORDINGS, OR OTHER MATERIAL THAT IS LOST, DELETED, OR BECOMES UNAVAILABLE ON, OR IN CONNECTION WITH, ANY SITE THAT IS NOT ON ENTERPRISE GRADE — WHETHER THE SITE IS ON THE BASIC GRADE, THE PREMIUM GRADE, OR A FREE TRIAL. This includes, without limitation, work lost when the system shuts down for you or your access stops for any reason, including: the end of a free trial; exhaustion of your credits or of your grade\u2019s credit ceiling; suspension for non-payment or under the Invicta User Agreement; cancellation; and the expiry of your grade\u2019s retention window.',
      'Retention windows are part of your grade: replay retention is 30 days on Basic (Invicta Personal), 365 days on Premium (Invicta Pro), and unlimited on Enterprise Grade (Invicta Business). Material older than your grade\u2019s retention window may be permanently deleted without further notice, and Elevate for Humanity is not responsible for it.',
      'If work matters to you or to any business, keep it on an Enterprise Grade site and keep your own backups. By accepting this addendum you acknowledge that using a Basic site, a Premium site, or a free trial for work you cannot afford to lose is entirely at your own risk.',
    ],
  },
  {
    heading: '6. Changes to this addendum',
    body: [
      'If we change this addendum, the new version applies from your next purchase, renewal, or trial action, and the version you accepted is kept on your acceptance record. Grade definitions follow the plan catalog: if a plan\u2019s included monthly credits change for a future period, that plan\u2019s grade ceiling for that future period changes by the same amount, and changes never alter a period you have already paid for.',
    ],
  },
];
