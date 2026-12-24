import type { ProgramSchema } from '@/lib/programs/program-schema';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';

export const COSMETOLOGY: ProgramSchema = {
  slug: 'cosmetology-apprenticeship',
  title: 'Cosmetology Apprenticeship',
  subtitle:
    'Build cosmetology skills through the registered 2,000–2,500-hour hybrid term, 154 RTI hours, and supervised salon practice. Indiana licensing is a separate step.',
  sector: 'personal-services',
  category: 'Cosmetology',
  programType: 'apprenticeship',
  heroImage: '/images/pexels/cosmetology.webp',
  heroImageAlt: 'Cosmetology apprentice styling hair in a salon',
  videoSrc: '/videos/cosmetology-salon.mp4',
  deliveryMode: 'in-person',
  deliveredBy: 'Partner',
  durationWeeks: 52,
  hoursPerWeekMin: 35,
  hoursPerWeekMax: 40,
  hoursBreakdown: { onlineInstruction: 154, handsOnLab: 0, examPrep: 0, careerPlacement: 0 },
  schedule: 'Full-time, Mon–Sat (varies by salon)',
  cohortSize: '1–3 apprentices per salon',
  fundingStatement: 'Apprenticeship enrollment is self-pay only. Review the published tuition and available payment terms before applying.',
  selfPayCost: '$6,000',
  badge: 'Earn & Learn',
  badgeColor: 'purple',
  credentials: [
    {
      name: 'Indiana Cosmetology License',
      issuer: 'Indiana Professional Licensing Agency (IPLA)',
      description: 'State license to practice cosmetology in Indiana.',
      validity: 'Renewable every 4 years',
    },
    {
      name: 'Infection Control Certificate',
      issuer: 'Elevate for Humanity',
      description: 'Sanitation and infection control for personal services.',
      validity: '2 years',
    },
    {
      name: 'CPR/AED/First Aid',
      issuer: 'American Heart Association',
      description: 'Emergency response certification.',
      validity: '2 years',
    },
  ],
  outcomes: [
    {
      statement: 'Perform haircuts, coloring, and chemical services on live clients',
      assessedAt: 'Ongoing',
    },
    { statement: 'Complete the registered 2,000–2,500-hour hybrid term and 154 RTI hours', assessedAt: 'Registered-program completion' },
    {
      statement:
        'Pass the Indiana cosmetology theory (written) examination — Indiana has no separate state practical exam — and complete the program-administered final practical demonstration',
      assessedAt: 'After registered completion and state eligibility review',
    },
    { statement: 'Maintain sanitation and infection control standards', assessedAt: 'Ongoing' },
    {
      statement: 'Build a client portfolio demonstrating range of services',
      assessedAt: 'Month 10',
    },
  ],
  careerPathway: [
    {
      title: 'Cosmetology Apprentice',
      timeframe: '0–12 months',
      requirements: 'Enrolled in apprenticeship',
      salaryRange: '$20,000–$28,000',
    },
    {
      title: 'Licensed Cosmetologist',
      timeframe: '12–18 months',
      requirements: 'Indiana license',
      salaryRange: '$28,000–$45,000',
    },
    {
      title: 'Senior Stylist',
      timeframe: '2–5 years',
      requirements: 'License + clientele',
      salaryRange: '$40,000–$65,000',
    },
    {
      title: 'Salon Owner/Manager',
      timeframe: '5+ years',
      requirements: 'Business experience',
      salaryRange: '$50,000–$100,000+',
    },
  ],
  weeklySchedule: [
    {
      week: 'Months 1–2',
      title: 'Foundations & Sanitation',
      competencyMilestone: 'Demonstrate sanitation protocols and basic tool handling',
    },
    {
      week: 'Months 3–4',
      title: 'Haircutting Fundamentals',
      competencyMilestone: 'Perform basic haircuts under supervision',
    },
    {
      week: 'Months 5–6',
      title: 'Color & Chemical Services',
      competencyMilestone: 'Apply color and perform chemical treatments',
    },
    {
      week: 'Months 7–8',
      title: 'Advanced Styling',
      competencyMilestone: 'Execute advanced cuts and styling techniques',
    },
    {
      week: 'Months 9–10',
      title: 'Client Management',
      competencyMilestone: 'Build client portfolio and manage appointments',
    },
    {
      week: 'Months 11–12',
      title: 'Exam Prep & Licensing',
      competencyMilestone:
        'Pass the Indiana cosmetology theory (written) examination and complete the program-administered final practical demonstration',
    },
  ],
  curriculum: [
    {
      title: 'Hair Services',
      topics: [
        'Haircutting techniques',
        'Color theory and application',
        'Chemical straightening and perms',
        'Styling and finishing',
        'Hair and scalp analysis',
      ],
    },
    {
      title: 'Skin & Nail Services',
      topics: [
        'Facials and skin analysis',
        'Manicures and pedicures',
        'Skin analysis and Fitzpatrick skin types',
        'Makeup application',
        'Sanitation for each service',
      ],
    },
    {
      title: 'Salon Business',
      topics: [
        'Client consultation',
        'Appointment scheduling',
        'Retail product knowledge',
        'Social media marketing',
        'Indiana licensing requirements',
      ],
    },
    {
      title: 'Safety & Sanitation',
      topics: [
        'Infection control',
        'Chemical safety',
        'Ergonomics',
        'OSHA salon standards',
        'Indiana Board of Cosmetology rules',
      ],
    },
  ],
  complianceAlignment: [
    {
      standard: 'Indiana IPLA Cosmetology Standards',
      description: 'Registered hybrid completion and applicable Indiana examination and licensing requirements are reviewed separately.',
    },
    {
      standard: 'Federal registration disclosure',
      description: 'The verified RAPIDS inventory lists Hair Stylist (existing title: Cosmetologist), occupation 0096HY V1, as registered. The signed occupation outline, approved employer placement, and separate Indiana licensing requirements govern completion.',
    },

  ],
  trainingPhases: [
    {
      phase: 1,
      title: 'Foundations',
      weeks: 'Months 1–3',
      focus: 'Sanitation, tool handling, and basic haircutting.',
      labCompetencies: [
        'Demonstrate sanitation protocols',
        'Perform shampoo and conditioning services',
        'Execute basic haircuts under supervision',
      ],
    },
    {
      phase: 2,
      title: 'Core Services',
      weeks: 'Months 4–6',
      focus: 'Color, chemical services, and skin/nail care.',
      labCompetencies: [
        'Apply hair color accurately',
        'Perform chemical treatments safely',
        'Provide basic skin and nail services',
      ],
    },
    {
      phase: 3,
      title: 'Advanced Skills',
      weeks: 'Months 7–9',
      focus: 'Advanced cutting, styling, and client management.',
      labCompetencies: [
        'Execute advanced cuts and styles',
        'Manage client consultations independently',
        'Build service portfolio',
      ],
    },
    {
      phase: 4,
      title: 'Licensing Prep',
      weeks: 'Months 10–12',
      focus: 'Exam preparation and licensing.',
      labCompetencies: [
        'Pass practice theory exam at 80%+',
        'Complete the program-administered final practical demonstration',
        'Submit licensing application',
      ],
    },
  ],
  credentialPipeline: [
    {
      training: 'Cosmetology Apprenticeship (12 months)',
      certification: 'Indiana Cosmetology License',
      certBody: 'Indiana Professional Licensing Agency',
      jobRole: 'Licensed Cosmetologist',
    },
  ],
  laborMarket: {
    medianSalary: 33400,
    salaryRange: '$20,000–$100,000+',
    growthRate: '8% (faster than average)',
    source: 'U.S. Bureau of Labor Statistics',
    sourceYear: 2024,
    region: 'Indianapolis-Carmel-Anderson MSA',
  },
  careers: [
    { title: 'Cosmetologist', salary: '$28,000–$45,000' },
    { title: 'Hair Colorist', salary: '$35,000–$60,000' },
    { title: 'Salon Manager', salary: '$40,000–$55,000' },
    { title: 'Salon Owner', salary: '$50,000–$100,000+' },
  ],
  cta: {
    applyHref: '/programs/cosmetology-apprenticeship/apply',
    requestInfoHref: '/programs/cosmetology-apprenticeship/request-info',
    careerConnectHref:
      'https://www.indianacareerconnect.com/jobs/search?q=cosmetologist&location=Indiana',
    advisorHref: '/contact',
    courseHref: '/programs/cosmetology-apprenticeship',
  },
  admissionRequirements: [
    '16 years or older',
    'High school diploma or GED (or actively pursuing)',
    'Interest in cosmetology career',
    'Background check required',
  ],
  equipmentIncluded: 'Basic tool kit provided. Salon supplies provided by host salon.',
  modality: 'In-person — supervised training in a licensed salon',
  facilityInfo: 'Partner salons in Indianapolis area',
  employerPartners: ['Licensed salons in Indianapolis area'],
  pricingIncludes: [
    '2,000–2,500-hour hybrid term plus 154 RTI hours',
    'Related instruction',
    'Infection control certification',
    'CPR/First Aid',
    'Licensing exam prep',
    'Career placement support',
  ],
  paymentTerms:
    'Apprenticeship tuition is self-pay only. Review the current deposit, installment schedule, and any available provider-approved financing terms before checkout.',
  // ─── Content model ──────────────────────────────────────────────
  deliveryModel: 'partner',
  deliveryModelDetail: 'hybrid',
  partnerProvider: 'elevate-lms',
  fundingOptions: ['self_pay'],
  funding: {
    fssa_eligible: false,
    snap_et_eligible: false,
    wioa_eligible: false,   // NOT on Indiana ETPL — tuition not covered by WIOA
    etpl_approved: false,
    wrg_eligible: false,
  },
  enrollmentType: 'internal',
  partnerCourses: [
    {
      courseId: 'prestige-elevation-cosmetology-curriculum',
      label: 'Prestige Elevation Cosmetology Curriculum',
      partnerName: 'Elevate for Humanity',
      credentialIssued: 'Cosmetology Certificate',
      duration: '154 registered RTI hours; curriculum assigned by Elevate',
      required: true,
    },
  ],
  microCourses: [
    {
      courseId: 'hsi-cpr-aed',
      label: 'CPR/AED Certification',
      partnerName: 'Approved CPR/AED credential provider',
      credentialIssued: 'CPR/AED Certification',
      duration: '4 hours',
      required: true,
      enrollmentUrl: 'https://www.hsi.com/courses/cpr-aed',
    },
  ],

  faqs: [
    {
      question: 'How is this different from cosmetology school?',
      answer:
        'An apprenticeship lets you earn while you learn in a real salon. The registered term is 2,000–2,500 hours with 154 RTI hours. Approved host-salon employment and its wage arrangement are confirmed before training. Tuition is self-pay only.',
    },
    {
      question: 'Do I get paid during the apprenticeship?',
      answer: 'Yes. Apprentices are employees of the host salon and receive wages during training.',
    },
    {
      question: 'How long does it take?',
      answer:
        'Approximately 12 months at full-time (35–40 hours/week). Part-time schedules take longer.',
    },
  ],
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'Cosmetology Apprenticeship' },
  ],
  metaTitle: 'Cosmetology Apprenticeship | Elevate for Humanity',
  metaDescription:
    'Explore a registered hybrid cosmetology apprenticeship with a 2,000–2,500-hour term, 154 RTI hours, self-pay tuition, and supervised Host Salon training.',
};
