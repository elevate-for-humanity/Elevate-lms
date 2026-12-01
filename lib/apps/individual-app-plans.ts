/**
 * Individual (per-user) subscription plans for Elevate Store apps.
 * Billed monthly through the provider-neutral billing system; current checkout uses QuickBooks invoices.
 *
 * IMPORTANT: these plans grant access to one authenticated user account.
 * Organization-wide seats, shared entity ownership, white-label delivery and
 * contractual SLAs are enterprise procurement capabilities and must not be
 * represented here unless backed by an organization entitlement contract.
 */

import { COURSE_BUILDER_MONTHLY_PRICE } from '@/lib/course-builder/offer';

export type IndividualAppSlug =
  | 'website-builder'
  | 'sam-gov'
  | 'grants'
  | 'course-builder';

export type IndividualPlanId = 'starter' | 'professional' | 'enterprise';

export interface IndividualPlanDefinition {
  id: IndividualPlanId;
  name: string;
  priceMonthly: number;
  priceLabel: string;
  features: string[];
  popular?: boolean;
}

export interface IndividualAppCatalog {
  slug: IndividualAppSlug;
  displayName: string;
  tagline: string;
  trialDays: number;
  trialHref: string;
  appHref: string;
  importHref?: string;
  /** Store page for this app when it is not the generic /store/apps/<slug>. */
  storeHref?: string;
  plans: IndividualPlanDefinition[];
}

const WEBSITE_BUILDER_PLANS: IndividualPlanDefinition[] = [
  {
    id: 'starter',
    name: 'Starter',
    priceMonthly: 29,
    priceLabel: '$29/mo',
    features: [
      '1 website',
      '5 pages',
      'Basic templates',
      'Curated licensed photos and graphics in finished sites',
      'Elevate subdomain',
      'Email support',
    ],
  },
  {
    id: 'professional',
    name: 'Professional',
    priceMonthly: 79,
    priceLabel: '$79/mo',
    popular: true,
    features: [
      '3 websites',
      'Unlimited pages',
      'All templates',
      'Curated licensed video, photos, graphics, fonts, music, and effects in finished sites',
      'Custom domain',
      'LMS enrollment widgets',
      'Import existing site',
      'Priority support',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    priceMonthly: 199,
    priceLabel: '$199/mo',
    features: [
      'Unlimited websites for the licensed user',
      'Advanced builder controls',
      'Full governed creative library for finished websites and stores',
      'Import existing sites',
      'Priority support',
      'Organization licensing available through procurement review',
    ],
  },
];

const SAM_GOV_PLANS: IndividualPlanDefinition[] = [
  {
    id: 'starter',
    name: 'Starter',
    priceMonthly: 49,
    priceLabel: '$49/mo',
    features: ['1 entity', 'Registration workspace', 'Renewal reminders', 'Email support'],
  },
  {
    id: 'professional',
    name: 'Professional',
    priceMonthly: 149,
    priceLabel: '$149/mo',
    popular: true,
    features: [
      'Up to 5 entity records',
      'Compliance dashboard',
      'Document organization',
      'Priority support',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    priceMonthly: 399,
    priceLabel: '$399/mo',
    features: [
      'Unlimited entity records for the licensed user',
      'Renewal reminders and private document organization',
      'Priority support',
      'Organization licensing available through procurement review',
    ],
  },
];

const GRANTS_PLANS: IndividualPlanDefinition[] = [
  {
    id: 'starter',
    name: 'Starter',
    priceMonthly: 79,
    priceLabel: '$79/mo',
    features: [
      '50 grant searches/mo',
      'Basic matching workflow',
      'Deadline visibility',
      'Saved-grant organization',
    ],
  },
  {
    id: 'professional',
    name: 'Professional',
    priceMonthly: 199,
    priceLabel: '$199/mo',
    popular: true,
    features: [
      '500 grant searches/mo',
      'Application tracking',
      'Budget and notes workspace',
      'Priority support',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    priceMonthly: 499,
    priceLabel: '$499/mo',
    features: [
      '2,000 grant searches/mo',
      'Application tracking and budget workspace',
      'Priority support',
      'Organization licensing available through procurement review',
    ],
  },
];

/**
 * Standalone Course Builder. Unlike the per-user apps above, delivery
 * provisions the buyer's own personal workspace and grants that workspace the
 * `course_builder` entitlement (see apply_paid_course_builder_subscription).
 * The price is the published offer in lib/course-builder/offer.ts — the store
 * page and this catalog must never drift apart.
 */
const COURSE_BUILDER_PLANS: IndividualPlanDefinition[] = [
  {
    id: 'starter',
    name: 'Course Builder',
    priceMonthly: COURSE_BUILDER_MONTHLY_PRICE,
    priceLabel: `$${COURSE_BUILDER_MONTHLY_PRICE}/mo`,
    features: [
      'Your own Course Builder workspace',
      '2,500 course-draft credits each month',
      'Short, standard, and extended course drafts',
      'Lessons, media, resources, and assessments',
      'LMS delivery and learner progress tracking',
      'Email support',
    ],
  },
];

export const INDIVIDUAL_APP_CATALOG: Record<IndividualAppSlug, IndividualAppCatalog> = {
  'website-builder': {
    slug: 'website-builder',
    displayName: 'Website Builder',
    tagline: 'For individual providers and small training businesses',
    trialDays: 14,
    trialHref: '/apps/website-builder/start-trial',
    appHref: '/apps/website-builder',
    importHref: '/apps/website-builder/import',
    plans: WEBSITE_BUILDER_PLANS,
  },
  'sam-gov': {
    slug: 'sam-gov',
    displayName: 'SAM.gov Manager',
    tagline: 'For individual contractors and small businesses',
    trialDays: 14,
    trialHref: '/apps/sam-gov/start-trial',
    appHref: '/apps/sam-gov',
    plans: SAM_GOV_PLANS,
  },
  grants: {
    slug: 'grants',
    displayName: 'Grants Discovery',
    tagline: 'For individual grant writers and small nonprofits',
    trialDays: 14,
    trialHref: '/apps/grants/start-trial',
    appHref: '/apps/grants',
    plans: GRANTS_PLANS,
  },
  'course-builder': {
    slug: 'course-builder',
    displayName: 'Course Builder',
    tagline: 'For instructors and training businesses building their own courses',
    trialDays: 14,
    trialHref: '/apps/course-builder/sample',
    appHref: '/apps/course-builder',
    storeHref: '/store/course-builder',
    plans: COURSE_BUILDER_PLANS,
  },
};

export function getIndividualAppCatalog(slug: string): IndividualAppCatalog | null {
  if (Object.hasOwn(INDIVIDUAL_APP_CATALOG, slug)) {
    return INDIVIDUAL_APP_CATALOG[slug as IndividualAppSlug];
  }
  return null;
}
