import type { ProgramSchema } from '@/lib/programs/program-schema';
export const CULINARY: ProgramSchema = {
  slug: 'youth-culinary-apprenticeship',
  title: 'Youth Culinary / Production Cook Apprenticeship',
  subtitle:
    'Earn ServSafe certification and culinary skills through a registered apprenticeship. Hands-on training in a professional kitchen.',
  sector: 'personal-services',
  category: 'Culinary Arts',
  programType: 'apprenticeship',
  heroImage: '/images/pexels/culinary.webp',
  heroImageAlt: 'Culinary apprentice preparing food in a professional kitchen',
  videoSrc: '/videos/graduation-success.mp4',
  deliveryMode: 'in-person',
  deliveredBy: 'Partner',
  durationWeeks: 26,
  hoursPerWeekMin: 30,
  hoursPerWeekMax: 40,
  hoursBreakdown: { onlineInstruction: 120, handsOnLab: 800, examPrep: 40, careerPlacement: 40 },
  schedule: 'Full-time, varies by kitchen (30–40 hrs/week)',
  cohortSize: '2–4 apprentices per kitchen',
  fundingStatement: 'Earn while you learn — paid apprenticeship',
  selfPayCost: 'Contact advisor for current tuition',
  badge: 'Earn & Learn',
  badgeColor: 'purple',
  credentials: [
    {
      name: 'ServSafe Food Protection Manager',
      issuer: 'National Restaurant Association',
      description: 'Industry-standard food safety management certification.',
      validity: '5 years',
    },
    {
      name: 'ServSafe Food Handler',
      issuer: 'National Restaurant Association',
      description: 'Food safety certification for food service workers.',
      validity: '3 years',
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
      statement: 'Prepare dishes using classical cooking techniques (sauté, braise, roast, grill)',
      assessedAt: 'Month 3',
    },
    {
      statement: 'Demonstrate knife skills meeting professional speed and safety standards',
      assessedAt: 'Month 2',
    },
    {
      statement: 'Apply food safety and sanitation protocols per ServSafe standards',
      assessedAt: 'Month 1',
    },
    {
      statement: 'Plan and execute a multi-course menu under time constraints',
      assessedAt: 'Month 5',
    },
    {
      statement: 'Calculate food costs and manage inventory for a kitchen station',
      assessedAt: 'Month 4',
    },
  ],
  careerPathway: [
    {
      title: 'Prep Cook / Line Cook',
      timeframe: '0–6 months',
      requirements: 'ServSafe + apprenticeship',
      salaryRange: '$26,000–$34,000',
    },
    {
      title: 'Line Cook / Station Chef',
      timeframe: '6–18 months',
      requirements: 'Experience + skills',
      salaryRange: '$30,000–$40,000',
    },
    {
      title: 'Sous Chef',
      timeframe: '2–5 years',
      requirements: 'Kitchen management experience',
      salaryRange: '$40,000–$55,000',
    },
    {
      title: 'Executive Chef',
      timeframe: '5+ years',
      requirements: 'Leadership + menu development',
      salaryRange: '$55,000–$80,000',
    },
  ],
  weeklySchedule: [
    {
      week: 'Month 1',
      title: 'Kitchen Safety & ServSafe',
      competencyMilestone: 'Pass ServSafe Food Handler exam and demonstrate kitchen safety',
    },
    {
      week: 'Month 2',
      title: 'Knife Skills & Prep',
      competencyMilestone: 'Execute standard cuts at professional speed',
    },
    {
      week: 'Month 3',
      title: 'Cooking Techniques',
      competencyMilestone: 'Prepare dishes using sauté, braise, roast, and grill methods',
    },
    {
      week: 'Month 4',
      title: 'Station Management',
      competencyMilestone: 'Manage a kitchen station during service',
    },
    {
      week: 'Month 5',
      title: 'Menu Planning & Costing',
      competencyMilestone: 'Plan and cost a multi-course menu',
    },
    {
      week: 'Month 6',
      title: 'ServSafe Manager & Placement',
      competencyMilestone: 'Pass ServSafe Manager exam and complete career portfolio',
    },
  ],
  curriculum: [
    {
      title: 'Culinary Fundamentals',
      topics: [
        'Knife skills and cuts',
        'Stocks, sauces, and soups',
        'Cooking methods',
        'Seasoning and flavor development',
        'Plating and presentation',
      ],
    },
    {
      title: 'Food Safety',
      topics: [
        'Temperature control',
        'Cross-contamination prevention',
        'Personal hygiene',
        'Cleaning and sanitizing',
        'HACCP principles',
      ],
    },
    {
      title: 'Kitchen Operations',
      topics: [
        'Station setup and breakdown',
        'Inventory management',
        'Food cost calculation',
        'Menu planning',
        'Team communication',
      ],
    },
  ],
  complianceAlignment: [
    {
      standard: 'ServSafe Standards',
      description: 'Training meets National Restaurant Association food safety standards.',
    },
    {
      standard: 'Federal registration disclosure',
      description: 'Youth Culinary / Production Cook (3010CB V1) is an active registered competency-based occupation under 2Exclusive llc-s, program 2025-IN-132301, verified directly in RAPIDS on November 1, 2026. The instructional outline on this page is separate from the full signed occupation requirements.',
    },
    {
      standard: 'WIOA Title I',
      description: 'Eligible for WIOA supportive services during apprenticeship.',
    },
  ],
  credentialPipeline: [
    {
      training: 'Culinary Apprenticeship (6 months)',
      certification: 'ServSafe Food Protection Manager',
      certBody: 'National Restaurant Association',
      jobRole: 'Line Cook / Sous Chef',
    },
  ],
  laborMarket: {
    medianSalary: 32000,
    salaryRange: '$26,000–$80,000',
    growthRate: '6% (faster than average)',
    source: 'U.S. Bureau of Labor Statistics',
    sourceYear: 2024,
    region: 'Indianapolis-Carmel-Anderson MSA',
  },
  careers: [
    { title: 'Line Cook', salary: '$26,000–$34,000' },
    { title: 'Sous Chef', salary: '$40,000–$55,000' },
    { title: 'Executive Chef', salary: '$55,000–$80,000' },
  ],
  cta: {
    applyHref: '/apply?program=culinary-apprenticeship',
    requestInfoHref: '/programs/culinary-apprenticeship/request-info',
    careerConnectHref:
      'https://www.indianacareerconnect.com/jobs/search?q=culinary+chef&location=Indiana',
    advisorHref: '/contact',
    courseHref: '/programs/culinary-apprenticeship',
  },
  admissionRequirements: [
    '18 years or older',
    'High school diploma or GED',
    'Interest in culinary career',
    'Able to stand for extended periods',
  ],
  equipmentIncluded: 'Knife kit provided. Kitchen uniforms and supplies provided by host kitchen.',
  modality: 'In-person — supervised training in a professional kitchen',
  facilityInfo: 'Partner restaurants and kitchens in Indianapolis area',
  employerPartners: ['Indianapolis-area restaurants and catering companies'],
  pricingIncludes: [
    '1,000 hours of training — theory plus supervised kitchen lab',
    'ServSafe certifications',
    'Knife kit',
    'CPR/First Aid',
    'Career placement support',
  ],
  paymentTerms: 'Earn while you learn — apprentices are paid by the host kitchen.',
  faqs: [
    {
      question: 'Do I get paid?',
      answer:
        'Yes. Apprentices are employees of the host kitchen and receive wages during training.',
    },
    {
      question: 'Do I need cooking experience?',
      answer: 'No. The apprenticeship starts with fundamentals and builds skills progressively.',
    },
  ],
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'Culinary Apprenticeship' },
  ],
  metaTitle: 'Culinary Apprenticeship | ServSafe Certified | Indianapolis',
  metaDescription:
    'Earn ServSafe certification through a paid culinary apprenticeship. Hands-on training in professional kitchens. Indianapolis.',


  fundingOptions: ['impact', 'employer_paid', 'self_pay'],
  funding: {
    wioa_eligible: false,
    fssa_eligible: true,
    wrg_eligible: false,
    jobReadyIndyEligible: false,
    fundingNotes: 'FSSA IMPACT or other support may be available only after individual eligibility and written authorization. Federal occupation registration is verified separately in RAPIDS; it does not establish participant funding eligibility.',
  },
};
