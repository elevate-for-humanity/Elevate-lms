import type { ProgramSchema } from '@/lib/programs/program-schema';

/** Community Health Worker — standalone ETPL pathway (slug: chw-cert / community-health). */
export const COMMUNITY_HEALTH_WORKER: ProgramSchema = {
  slug: 'chw-cert',
  title: 'Community Health Worker (CHW) Certification',
  subtitle:
    'Indiana CHW certification in 8–10 weeks. Bridge community health, outreach, and care navigation careers.',
  sector: 'healthcare',
  category: 'Healthcare & Human Services',
  programType: 'workforce',
  heroImage: '/images/pexels/medical-assistant.webp',
  heroImageAlt: 'Community health worker supporting a patient in the community',
  videoSrc: '/videos/cna-hero.mp4',
  deliveryMode: 'hybrid',
  deliveredBy: 'Elevate',
  durationWeeks: 9,
  hoursPerWeekMin: 15,
  hoursPerWeekMax: 20,
  hoursBreakdown: {
    onlineInstruction: 40,
    handsOnLab: 60,
    examPrep: 20,
    careerPlacement: 10,
  },
  schedule: 'Monthly cohort start — hybrid (online + community practicum)',
  cohortSize: '10–15 participants per cohort',
  fundingStatement:
    'WIOA and Workforce Ready Grant funding available for eligible Indiana residents. Self-pay available.',
  selfPayCost: '$3,800',
  fundingOptions: ['wioa', 'wrg', 'wioa', 'self_pay'],
  badge: 'ETPL Listed',
  badgeColor: 'green',
  credentials: [
    {
      name: 'Indiana Community Health Worker Certificate',
      issuer: 'Indiana State Department of Health',
      description:
        'Credential for community-based health outreach, navigation, and education roles.',
      validity: 'Renewal per state requirements',
    },
  ],
  outcomes: [
    {
      statement: 'Conduct community needs assessments and connect clients to health and social services',
      assessedAt: 'Week 4',
    },
    {
      statement: 'Document client encounters and maintain HIPAA-compliant records',
      assessedAt: 'Week 6',
    },
    {
      statement: 'Complete supervised community practicum hours with competency sign-off',
      assessedAt: 'Week 9',
    },
    {
      statement: 'Educate individuals and families on health topics and preventive care',
      assessedAt: 'Week 5',
    },
    {
      statement: 'Demonstrate cultural competency and effective communication with diverse populations',
      assessedAt: 'Week 8',
    },
  ],
  careerPathway: [
    {
      title: 'Community Health Worker',
      timeframe: '0–1 year',
      requirements: 'CHW certificate + employer onboarding',
      salaryRange: 'Employer-set',
    },
  ],
  weeklySchedule: [],
  // Summarize the existing authored outcomes and legacy catalog topics;
  // do not invent hours, credentials, placement partners or a weekly schedule.
  curriculum: [
    { title: 'Community Outreach & Navigation', topics: ['Community needs assessment', 'Connecting clients to health and social services', 'Advocacy'] },
    { title: 'Health Education & Communication', topics: ['Preventive care education', 'Cultural competency', 'Effective communication'] },
    { title: 'Client Documentation & Practicum', topics: ['Client encounter documentation', 'Confidential records', 'Supervised community practicum and competency sign-off'] },
  ],
  complianceAlignment: [
    { standard: 'HIPAA privacy practices', description: 'Protect client information and maintain confidential encounter records, consistent with the documented program outcome.' },
  ],
  // National occupational data, not an Indiana-specific or graduate wage promise.
  laborMarket: {
    medianSalary: 51850,
    salaryRange: '$38,810–$77,180 (10th–90th percentile)',
    growthRate: '13% projected growth, 2025–2035',
    source: 'U.S. Bureau of Labor Statistics, Occupational Outlook Handbook, Community Health Workers (https://www.bls.gov/ooh/community-and-social-service/community-health-workers.htm)',
    sourceYear: 2025,
    region: 'United States',
  },
  careers: [
    { title: 'Community Health Worker', salary: 'Employer-set' },
    { title: 'Health Educator', salary: 'Employer-set; role requirements vary' },
    { title: 'Outreach Coordinator', salary: 'Employer-set; role requirements vary' },
  ],
  cta: {
    applyHref: '/programs/chw-cert/apply',
    advisorHref: '/contact',
  },
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'Community Health Worker (CHW) Certification' },
  ],
  faqs: [],
  metaTitle: 'Community Health Worker (CHW) Certification | Elevate for Humanity',
  metaDescription:
    'Earn Indiana CHW certification in 8–10 weeks. WIOA and WRG funding available for eligible residents.',
  funding: {
    fssa_eligible: false,
    wioa_eligible: true,
    wrg_eligible: true,
    etpl_approved: true,
    fundingNotes: 'Indiana ETPL-listed community health worker pathway.',
  },
  enrollmentType: 'internal',
  deliveryModel: 'internal',
};
