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
  curriculum: [
    {
      title: 'Foundations of Community Health Work',
      topics: [
        'The CHW role in community-based health outreach, navigation, and education',
        'Indiana Community Health Worker Certificate scope of practice and requirements',
        'Ethics, boundaries, and working as part of a care team',
        'Social determinants of health and the communities CHWs serve',
      ],
    },
    {
      title: 'Communication & Cultural Competency',
      topics: [
        'Demonstrate cultural competency and effective communication with diverse populations',
        'Motivational conversation and active-listening techniques',
        'Health literacy — explaining health topics in plain language',
      ],
    },
    {
      title: 'Health Education & Preventive Care',
      topics: [
        'Educate individuals and families on health topics and preventive care',
        'Chronic disease basics and prevention strategies',
        'Planning and delivering a community health education session',
      ],
    },
    {
      title: 'Community Assessment & Resource Navigation',
      topics: [
        'Conduct community needs assessments and connect clients to health and social services',
        'Mapping community resources and building a referral network',
        'Referral follow-through and closing the loop with providers',
      ],
    },
    {
      title: 'Documentation, Privacy & HIPAA',
      topics: [
        'Document client encounters completely and accurately',
        'Maintain HIPAA-compliant records and protect client confidentiality',
        'Consent, privacy incidents, and mandated reporting duties',
      ],
    },
    {
      title: 'Community Practicum & Certification Readiness',
      topics: [
        'Complete supervised community practicum hours with competency sign-off',
        'Certification exam preparation and review',
        'Career placement — resumes, interviews, and employer onboarding',
      ],
    },
  ],
  complianceAlignment: [
    {
      standard: 'Indiana State Department of Health — CHW Certification',
      description:
        'Program prepares students for the Indiana Community Health Worker Certificate issued by the Indiana State Department of Health.',
    },
    {
      standard: 'Indiana ETPL',
      description:
        'Indiana ETPL-listed community health worker pathway. WIOA and Workforce Ready Grant funding available for eligible Indiana residents.',
    },
    {
      standard: 'HIPAA',
      description:
        'Documentation and client-record training follows HIPAA privacy requirements for protected health information.',
    },
  ],
  laborMarket: {
    medianSalary: 51030,
    salaryRange: '$44,370–$63,150',
    growthRate: '11% (much faster than average)',
    source: 'U.S. Bureau of Labor Statistics',
    sourceYear: 2024,
    region: 'United States',
  },
  careers: [
    { title: 'Community Health Worker', salary: '$44,370–$63,150' },
    { title: 'Patient Navigator', salary: 'Employer-set' },
    { title: 'Community Outreach Worker', salary: 'Employer-set' },
    { title: 'Health Educator', salary: 'Employer-set' },
  ],
  breadcrumbs: [
    { label: 'Programs', href: '/programs' },
    { label: 'Healthcare', href: '/programs/healthcare' },
    { label: 'Community Health Worker (CHW) Certification' },
  ],
  cta: {
    applyHref: '/apply?program=chw-cert',
    requestInfoHref: '/contact?program=chw-cert',
  },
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
