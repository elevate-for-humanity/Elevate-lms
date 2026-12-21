/**
 * Simplified market entry: base plans + add-on marketplace.
 * QuickBooks invoice checkout: POST /api/store/platform-checkout
 * (Stripe is retired as a billing provider — see lib/billing/config.ts.)
 *
 * CANONICAL PRICING TABLE — the single source of truth for store plan and
 * add-on prices. The plans page, the demos, the commerce catalog, and
 * checkout amounts all read from this module; no other file may define
 * these prices (pinned by tests/platform-pricing-source-of-truth.node.test.mjs).
 *
 * Pricing is version-controlled: PRICING_VERSION identifies the current
 * table, and every correction is recorded in PRICE_CHANGE_LOG with the old
 * value, the new value, the source of truth, and the effective date. The
 * log is rendered on the plans page so applicants are never misled by a
 * silently changed price. Program tuition lives in the canonical program
 * pricing table (lib/programs/program-pricing.ts); corrections to program
 * prices are recorded in the same log below.
 */

import type { PlatformFeatureKey } from '@/lib/platform/features';
import { PlatformFeature } from '@/lib/platform/features';
import { COURSE_BUILDER_MONTHLY_PRICE } from '@/lib/course-builder/offer';

export const PRICING_VERSION = '2026.12.13.1';

export interface PriceChangeEntry {
  /** Plan id, add-on slug, or program slug whose price changed. */
  item: string;
  field: string;
  oldValue: number | null;
  newValue: number | null;
  /** ISO date the corrected value took effect. */
  effectiveDate: string;
  /** The record the corrected value was verified against. */
  source: string;
  /** Where the wrong value appeared, when known. */
  surface?: string;
}

export const PRICE_CHANGE_LOG: PriceChangeEntry[] = [
  // Dec 13, 2026: the live store displayed prices that matched neither this
  // canonical table nor the morning's verified walk. Each drifted value was
  // corrected back to the canonical table — prices are corrected, never
  // removed. Drifted values are as observed live Dec 13, 2026 (desktop
  // verification pass; integrity sweep §S1).
  { item: 'business', field: 'priceMonthly', oldValue: 79, newValue: 59, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'professional', field: 'priceMonthly', oldValue: 199, newValue: 99, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'paris-assistant', field: 'priceMonthly', oldValue: 49, newValue: 19, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'ellie-assistant', field: 'priceMonthly', oldValue: 39, newValue: 19, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'lizzy-assistant', field: 'priceMonthly', oldValue: 39, newValue: 29, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'zora-assistant', field: 'priceMonthly', oldValue: 39, newValue: 29, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'ai-addon', field: 'priceMonthly', oldValue: 29, newValue: 19, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'ai-voice', field: 'priceMonthly', oldValue: 39, newValue: 15, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'text-messaging', field: 'priceMonthly', oldValue: 19, newValue: 15, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'student-management', field: 'priceMonthly', oldValue: 99, newValue: 49, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'workforce-development', field: 'priceMonthly', oldValue: 149, newValue: 99, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'apprenticeship-management', field: 'priceMonthly', oldValue: 149, newValue: 99, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'employer-portal', field: 'priceMonthly', oldValue: 99, newValue: 49, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'credential-testing-center', field: 'priceMonthly', oldValue: 99, newValue: 49, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  { item: 'additional-location', field: 'priceMonthly', oldValue: 29, newValue: 25, effectiveDate: '2026-12-13', source: 'Canonical pricing table (lib/store/platform-pricing.ts), verified Dec 13, 2026', surface: 'live store plans display' },
  // Dec 13, 2026: Diesel Mechanic's canonical tuition is $5,500
  // (Elizabeth Greene, Dec 13, 2026; program record: partner-delivered,
  // ASE T-Series exam prep, 12 weeks). Two surfaces carried superseded
  // figures; both are corrected, and the TPP overview's credential line
  // was corrected in the same pass ('ASE Student Certification' ->
  // 'ASE T-Series Exam Prep').
  { item: 'diesel-mechanic', field: 'fullPrice', oldValue: 9500, newValue: 5500, effectiveDate: '2026-12-13', source: 'Canonical Diesel Mechanic program record (Elizabeth Greene, Dec 13, 2026)', surface: 'admin AI assistant program list' },
  { item: 'diesel-mechanic', field: 'fullPrice', oldValue: 4500, newValue: 5500, effectiveDate: '2026-12-13', source: 'Canonical Diesel Mechanic program record (Elizabeth Greene, Dec 13, 2026)', surface: 'TPP overview document' },
  // Dec 13, 2026: Automotive Technician was added to the canonical program
  // pricing table with NO price: no evidenced price exists in any record
  // (the $9,500 on its live page is uncorrected production-row copy, not a
  // verified price). The table records the absence rather than inventing
  // a figure; the production row correction runs through the parent route.
  { item: 'automotive-technician', field: 'fullPrice', oldValue: 9500, newValue: null, effectiveDate: '2026-12-13', source: 'No evidenced Automotive Technician price in any record (approved-course mapping, Dec 13, 2026)', surface: 'canonical program pricing table' },
];

export type BasePlanId = 'solo' | 'business' | 'professional';
export type BillingInterval = 'monthly' | 'annual';

export interface BasePlanDefinition {
  id: BasePlanId;
  name: string;
  priceMonthly: number;
  priceAnnual: number;
  maxUsers: number;
  maxLocations: number;
  maxContacts: number | null;
  features: PlatformFeatureKey[];
  featureBullets: string[];
  popular?: boolean;
}

export interface AddOnDefinition {
  slug: string;
  name: string;
  priceMonthly: number;
  description: string;
  features: PlatformFeatureKey[];
  bullets: string[];
  usageNote?: string;
  /** Keep legacy or managed billing slugs resolvable without advertising duplicate/unproven products. */
  hiddenFromMarketplace?: boolean;
}

export const BASE_PLANS: Record<BasePlanId, BasePlanDefinition> = {
  solo: {
    id: 'solo',
    name: 'Solo',
    priceMonthly: 29,
    priceAnnual: 290,
    maxUsers: 1,
    maxLocations: 1,
    maxContacts: 100,
    features: [
      PlatformFeature.CRM,
      PlatformFeature.WEBSITE,
      PlatformFeature.BOOKING,
      PlatformFeature.FORMS,
      PlatformFeature.EMAIL_MARKETING,
      PlatformFeature.AI_BASIC,
    ],
    featureBullets: [
      '1 user',
      'Website',
      'Booking calendar',
      'CRM',
      '100 contacts',
      'Forms',
      'Email marketing',
      'Basic AI content generation',
      '1 business location',
    ],
  },
  business: {
    id: 'business',
    name: 'Business',
    priceMonthly: 59,
    priceAnnual: 590,
    maxUsers: 3,
    maxLocations: 1,
    maxContacts: null,
    features: [
      PlatformFeature.CRM,
      PlatformFeature.WEBSITE,
      PlatformFeature.BOOKING,
      PlatformFeature.FORMS,
      PlatformFeature.EMAIL_MARKETING,
      PlatformFeature.AI_BASIC,
      PlatformFeature.AUTOMATIONS,
      PlatformFeature.INVOICING,
      PlatformFeature.LEAD_FUNNELS,
      PlatformFeature.CLIENT_PORTAL,
      PlatformFeature.SMS,
    ],
    featureBullets: [
      'Up to 3 users',
      'Everything in Solo',
      'Unlimited contacts',
      'Automations',
      'Invoicing',
      'Lead funnels',
      'Client portal',
      'SMS messaging',
    ],
    popular: true,
  },
  professional: {
    id: 'professional',
    name: 'Professional',
    priceMonthly: 99,
    priceAnnual: 990,
    maxUsers: 10,
    maxLocations: 1,
    maxContacts: null,
    features: [
      PlatformFeature.CRM,
      PlatformFeature.WEBSITE,
      PlatformFeature.BOOKING,
      PlatformFeature.FORMS,
      PlatformFeature.EMAIL_MARKETING,
      PlatformFeature.AI_BASIC,
      PlatformFeature.AUTOMATIONS,
      PlatformFeature.INVOICING,
      PlatformFeature.LEAD_FUNNELS,
      PlatformFeature.CLIENT_PORTAL,
      PlatformFeature.SMS,
      PlatformFeature.LMS,
      PlatformFeature.CERTIFICATES,
      PlatformFeature.WORKFLOW_AUTOMATION,
      PlatformFeature.REPORTING,
      PlatformFeature.CUSTOM_BRANDING,
    ],
    featureBullets: [
      'Up to 10 users',
      'Everything in Business',
      'LMS access',
      'Certificates',
      'Workflow automation',
      'Reporting dashboard',
      'Custom branding',
    ],
  },
};

export const ADD_ON_MARKETPLACE: AddOnDefinition[] = [
  {
    slug: 'ai-addon',
    name: 'AI Power Pack',
    priceMonthly: 19,
    description: 'Advanced AI content generation and embedded chat tools.',
    features: [
      PlatformFeature.AI_ADVANCED,
      PlatformFeature.AI_CONTENT,
      PlatformFeature.AI_CHAT_WIDGET,
    ],
    bullets: ['Advanced AI generation', 'AI content tools', 'AI chat widget'],
  },
  {
    slug: 'paris-assistant',
    name: 'PARIS Sales & Intake Assistant',
    priceMonthly: 19,
    description: 'Conversational lead qualification, intake, interviews and admissions support.',
    features: [PlatformFeature.AI_PARIS],
    bullets: [
      'Lead qualification',
      'Conversational intake',
      'Interview workflows',
      'Sales and admissions guidance',
    ],
  },
  {
    slug: 'ellie-assistant',
    name: 'ELLIE Learning & Support Assistant',
    priceMonthly: 19,
    description: 'Student, learner and customer support with course and enrollment guidance.',
    features: [PlatformFeature.AI_ELLIE],
    bullets: ['Learner support', 'Course guidance', 'Enrollment help', 'Knowledge assistance'],
  },
  {
    slug: 'lizzy-assistant',
    name: 'LIZZY Operations Assistant',
    priceMonthly: 29,
    description: 'Administrative operations, documents, queues and workflow assistance.',
    features: [PlatformFeature.AI_LIZZY],
    bullets: [
      'Operations support',
      'Document assistance',
      'Administrative queues',
      'Workflow guidance',
    ],
  },
  {
    slug: 'zora-assistant',
    name: 'ZORA Compliance Assistant',
    priceMonthly: 29,
    description: 'Compliance review, workforce documentation and audit assistance.',
    features: [PlatformFeature.AI_ZORA],
    bullets: [
      'Compliance review',
      'WIOA/workforce support',
      'Credential checks',
      'Audit assistance',
    ],
  },
  {
    slug: 'ai-team',
    name: 'AI Business Team',
    priceMonthly: 79,
    description: 'One discounted bundle with access to PARIS, ELLIE, LIZZY and ZORA.',
    features: [
      PlatformFeature.AI_PARIS,
      PlatformFeature.AI_ELLIE,
      PlatformFeature.AI_LIZZY,
      PlatformFeature.AI_ZORA,
    ],
    bullets: [
      'PARIS Sales & Intake',
      'ELLIE Learning & Support',
      'LIZZY Operations',
      'ZORA Compliance',
    ],
  },
  {
    slug: 'ai-voice',
    name: 'AI Voice',
    priceMonthly: 15,
    description: 'Voice input and spoken assistant responses for supported AI experiences.',
    features: [PlatformFeature.AI_VOICE],
    bullets: ['Speech input', 'Spoken responses', 'Hands-free guided experiences'],
    usageNote: 'Provider usage limits may apply',
  },
  {
    slug: 'text-messaging',
    name: 'Text Messaging',
    priceMonthly: 15,
    description:
      'SMS messaging for organizations that do not already have SMS included in their base plan.',
    features: [PlatformFeature.SMS],
    bullets: ['SMS outreach', 'Alerts and reminders tied to platform workflows'],
    usageNote: 'Carrier/provider usage and messaging-policy limits may apply',
  },
  {
    slug: 'course-creation-learning-platform',
    name: 'Course Creation & Learning Platform',
    priceMonthly: COURSE_BUILDER_MONTHLY_PRICE,
    // Paid organization delivery does not currently grant access to the staff-only builder.
    hiddenFromMarketplace: true,
    description:
      'Build, generate, publish and deliver complete instructor-led courses from one unified workspace.',
    features: [
      PlatformFeature.COURSE_BUILDER,
      PlatformFeature.COURSE_FACTORY,
      PlatformFeature.AI_CONTENT,
      PlatformFeature.LMS,
      PlatformFeature.CERTIFICATES,
    ],
    bullets: [
      'Unified Course Builder',
      'AI blueprints, lessons and assessments',
      'AI instructor video and narration workflows',
      'Learner LMS delivery',
      'Certificates and student progress tracking',
      '2,500 Course Builder credits each month',
      'Course structures remain available; AI generation and media use credits',
    ],
    usageNote: '2,500 monthly credits. Request a quote for more capacity.',
  },
  {
    slug: 'online-courses-lms',
    name: 'Online Courses / LMS',
    priceMonthly: 29,
    description: 'Courses, certificates, and student tracking.',
    features: [PlatformFeature.LMS, PlatformFeature.CERTIFICATES],
    bullets: ['Published course delivery', 'Certificates', 'Student tracking'],
    hiddenFromMarketplace: true,
  },
  {
    slug: 'community-hub',
    name: 'Community Hub',
    priceMonthly: 39,
    description:
      'Community functionality retained while tenant-level paid access enforcement is completed.',
    features: [
      PlatformFeature.COMMUNITY,
      PlatformFeature.COMMUNITY_GROUPS,
      PlatformFeature.COMMUNITY_EVENTS,
      PlatformFeature.COMMUNITY_GAMIFICATION,
      PlatformFeature.COMMUNITY_MEMBERSHIPS,
    ],
    bullets: [
      'Community experience available for managed evaluation',
      'Paid entitlement enforcement is not yet self-service',
    ],
    hiddenFromMarketplace: true,
  },
  {
    slug: 'course-builder',
    name: 'Course Builder',
    priceMonthly: 29,
    description: 'Build and manage structured courses, lessons and curriculum.',
    features: [PlatformFeature.COURSE_BUILDER],
    bullets: ['Course structures', 'Lesson management', 'Curriculum workflows'],
    hiddenFromMarketplace: true,
  },
  {
    slug: 'ai-course-factory',
    name: 'AI Course Factory',
    priceMonthly: 49,
    description: 'Generate course blueprints, lessons and assessments with AI.',
    features: [
      PlatformFeature.COURSE_FACTORY,
      PlatformFeature.COURSE_BUILDER,
      PlatformFeature.AI_CONTENT,
    ],
    bullets: [
      'AI blueprints',
      'Lesson generation',
      'Assessment generation',
      'Course Builder access',
    ],
    hiddenFromMarketplace: true,
  },
  {
    slug: 'student-management',
    name: 'Student Management',
    priceMonthly: 49,
    description: 'Enrollment, attendance, and transcripts.',
    features: [PlatformFeature.STUDENT_MANAGEMENT],
    bullets: ['Enrollment management', 'Attendance', 'Progress tracking', 'Transcript records'],
  },
  {
    slug: 'workforce-development',
    name: 'Workforce Development',
    priceMonthly: 99,
    description: 'WIOA, SNAP E&T, case notes, and outcomes.',
    features: [PlatformFeature.WORKFORCE],
    bullets: ['WIOA tracking', 'SNAP E&T tracking', 'Case notes', 'Outcome reporting'],
  },
  {
    slug: 'apprenticeship-management',
    name: 'Apprenticeship Management',
    priceMonthly: 99,
    description: 'RAPIDS, OJT, employers, and hour verification.',
    features: [PlatformFeature.APPRENTICESHIP],
    bullets: ['RAPIDS tracking', 'OJT tracking', 'Employer management', 'Hours verification'],
  },
  {
    slug: 'employer-portal',
    name: 'Employer Portal',
    priceMonthly: 49,
    description: 'Jobs, applicants, and workforce requests.',
    features: [PlatformFeature.EMPLOYER_PORTAL],
    bullets: ['Job postings', 'Applicant tracking', 'Workforce requests'],
  },
  {
    slug: 'credential-testing-center',
    name: 'Credential Testing Center',
    priceMonthly: 49,
    description: 'Exam scheduling and credential tracking.',
    features: [PlatformFeature.TESTING_CENTER],
    bullets: ['Exam scheduling', 'Testing management', 'Credential tracking'],
  },
  {
    slug: 'white-label-mobile',
    name: 'White Label Mobile App',
    priceMonthly: 199,
    description:
      'Managed branded mobile/PWA capability retained for existing catalog compatibility.',
    features: [PlatformFeature.WHITE_LABEL_MOBILE],
    bullets: ['Managed implementation', 'Branding and mobile/PWA scope confirmed before sale'],
    hiddenFromMarketplace: true,
  },
  {
    slug: 'additional-user',
    name: 'Additional User',
    priceMonthly: 10,
    description: 'Adds one licensed user beyond the base-plan limit.',
    features: [],
    bullets: ['Adds 1 licensed seat', 'Applied to your organization user limit'],
  },
  {
    slug: 'additional-location',
    name: 'Additional Location',
    priceMonthly: 25,
    description: 'Adds one business location beyond the base-plan limit.',
    features: [],
    bullets: ['Adds 1 business location', 'Applied to your organization location limit'],
  },
  {
    slug: 'additional-storage',
    name: 'Additional Storage',
    priceMonthly: 10,
    description: 'Adds 100 GB of document and media storage.',
    features: [],
    bullets: ['Adds 100 GB', 'Documents and media storage'],
  },
];

export function getBasePlan(id: string): BasePlanDefinition | null {
  if (Object.prototype.hasOwnProperty.call(BASE_PLANS, id)) return BASE_PLANS[id as BasePlanId];
  return null;
}

export function getAddOn(slug: string): AddOnDefinition | undefined {
  return ADD_ON_MARKETPLACE.find((a) => a.slug === slug);
}

export function priceCents(plan: BasePlanDefinition, interval: BillingInterval): number {
  const dollars = interval === 'annual' ? plan.priceAnnual : plan.priceMonthly;
  return Math.round(dollars * 100);
}

export function addonPriceCents(addon: AddOnDefinition, interval: BillingInterval = 'monthly'): number {
  return Math.round(addon.priceMonthly * 100) * (interval === 'annual' ? 12 : 1);
}

/** The plan card and the invoice use the same amounts. Resolve add-ons from
 * the catalog first. The server independently validates purchase eligibility. */
export function platformQuote(
  plan: BasePlanDefinition,
  paidAddons: readonly AddOnDefinition[],
  interval: BillingInterval,
) {
  const baseCents = priceCents(plan, interval);
  const lines = paidAddons.map((addon) => ({
    addon,
    unitAmountCents: addonPriceCents(addon, interval),
  }));
  const totalCents = lines.reduce((sum, line) => sum + line.unitAmountCents, baseCents);
  return { baseCents, lines, totalCents };
}

export function isAddonIncludedInPlan(addon: AddOnDefinition, plan: BasePlanDefinition): boolean {
  return addon.features.length > 0 && addon.features.every((feature) => plan.features.includes(feature));
}

export function overlappingAiTeamAddons(addons: readonly AddOnDefinition[]): AddOnDefinition[] {
  const team = addons.find((addon) => addon.slug === 'ai-team');
  if (!team) return [];
  return addons.filter((addon) =>
    addon.slug.endsWith('-assistant') &&
    addon.features.length > 0 &&
    addon.features.every((feature) => team.features.includes(feature)),
  );
}

export function licenseTierForPlan(planId: BasePlanId, interval: BillingInterval): string {
  return `${planId}_${interval}`;
}
