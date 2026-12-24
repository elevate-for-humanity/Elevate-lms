import type { ProgramSchema } from '@/lib/programs/program-schema';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { APPENDIX_A_STANDARDS } from '@/lib/compliance/appendix-a-standards';
const NAIL_STANDARD = APPENDIX_A_STANDARDS.manicurist;
export const NAIL_TECH: ProgramSchema = {
  slug: 'nail-technician-apprenticeship',
  title: 'Nail Technician Apprenticeship',
  subtitle:
    `Registered Indiana Manicurist apprenticeship: complete ${NAIL_STANDARD.competencyCount} verified occupational competencies and ${NAIL_STANDARD.relatedInstructionHours} RTI hours through supervised host-site training. Work hours are maintained as auditable training evidence under the competency-based standard.`,
  sector: 'personal-services',
  category: 'Nail Technology',
  programType: 'apprenticeship',
  heroImage: '/images/pexels/nail-tech.webp',
  heroImageAlt: 'Nail technician apprentice performing a manicure',
  deliveryMode: 'in-person',
  deliveredBy: 'Partner',
  // No fixed term is approved for the competency-based Manicurist standard.
  // Zero means unspecified; public duration copy must use the verified competencies/RTI.
  durationWeeks: 0,
  hoursPerWeekMin: 30,
  hoursPerWeekMax: 40,
  hoursBreakdown: { onlineInstruction: 210, handsOnLab: 0, examPrep: 0, careerPlacement: 0 },
  schedule: 'Competency-based progression through 19 Appendix A competencies, with 210 required RTI hours and supervised host-site practice. Work hours are documented as training evidence rather than used as a fixed completion denominator. Signed wage schedule (mentor rate $15.00/hour): apprentices start at $7.50/hour and step up with completed competencies — $8.00 at 4 competencies, $8.50 at 8, $9.00 at 12, $10.00 at 16, and $15.00 at all 19. Probationary period: 500 hours. Apprentice-to-mentor ratio: 1:1.',
  cohortSize: '1–3 apprentices per salon',
  fundingStatement: 'Apprenticeship enrollment is self-pay only. Review the published tuition and available payment terms before applying.',
  selfPayCost: '$6,000',
  fundingOptions: ['self_pay'],
  badge: 'Earn & Learn',
  badgeColor: 'purple',
  credentials: [
    {
      name: 'Indiana Nail Technician License',
      issuer: 'Indiana Professional Licensing Agency (IPLA)',
      description: 'State license to practice nail technology in Indiana.',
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
      statement: 'Perform manicures, pedicures, and nail enhancements on live clients',
      assessedAt: 'When service competency is demonstrated',
    },
    { statement: 'Complete 19 verified Appendix A competencies and 210 RTI hours with required sponsor documentation', assessedAt: 'Program completion' },
    {
      statement: 'Demonstrate readiness for the current Indiana manicurist licensing process',
      assessedAt: 'After registered-program completion',
    },
    { statement: 'Maintain sanitation and infection control standards', assessedAt: 'Ongoing' },
    { statement: 'Apply gel, acrylic, and nail art techniques', assessedAt: 'When enhancement competency is demonstrated' },
  ],
  careerPathway: [
    {
      title: 'Nail Tech Apprentice',
      timeframe: 'During supervised apprenticeship',
      requirements: 'Enrolled in apprenticeship',
      salaryRange: '$18,000–$24,000',
    },
    {
      title: 'Licensed Nail Technician',
      timeframe: 'After program completion and Indiana licensure',
      requirements: 'Indiana license',
      salaryRange: '$25,000–$40,000',
    },
    {
      title: 'Senior Nail Technician',
      timeframe: 'As professional experience and clientele develop',
      requirements: 'License + clientele',
      salaryRange: '$35,000–$55,000',
    },
    {
      title: 'Salon Owner',
      timeframe: 'When prepared to operate a salon',
      requirements: 'Business experience',
      salaryRange: '$45,000–$80,000+',
    },
  ],
  weeklySchedule: [
    {
      week: 'Competency stage 1',
      title: 'Sanitation & Nail Anatomy',
      competencyMilestone: 'Demonstrate sanitation protocols and identify nail structures',
    },
    {
      week: 'Competency stage 2',
      title: 'Manicure & Pedicure',
      competencyMilestone: 'Perform basic manicure and pedicure services',
    },
    {
      week: 'Competency stage 3',
      title: 'Gel & Acrylic Application',
      competencyMilestone: 'Apply gel and acrylic nail enhancements',
    },
    {
      week: 'Competency stage 4',
      title: 'Nail Art & Advanced Techniques',
      competencyMilestone: 'Execute nail art designs and advanced shaping',
    },
    {
      week: 'Competency stage 5',
      title: 'Exam Prep & Licensing',
      competencyMilestone: 'Pass Indiana nail tech theory and practical exams',
    },
  ],
  curriculum: [
    {
      title: 'Nail Services',
      topics: [
        'Manicure techniques',
        'Pedicure techniques',
        'Gel application and removal',
        'Acrylic application',
        'Nail art and design',
      ],
    },
    {
      title: 'Safety & Sanitation',
      topics: [
        'Infection control',
        'Chemical safety',
        'Tool sterilization',
        'Client consultation',
        'Indiana Board rules',
      ],
    },
    {
      title: 'Business Skills',
      topics: [
        'Client management',
        'Pricing services',
        'Social media marketing',
        'Retail sales',
        'Licensing requirements',
      ],
    },
  ],
  complianceAlignment: [
    {
      standard: 'Indiana IPLA Nail Technology Standards',
      description: 'State licensing requirements are tracked separately from registered-program completion requirements.',
    },
    {
      standard: 'DOL Registered Apprenticeship',
      description: 'Registered Manicurist occupation 2090CB: 19 verified competencies plus 210 required RTI hours.',
    },
  ],
  trainingPhases: [
    {
      phase: 1,
      title: 'Foundations',
      weeks: 'Foundational competency development',
      focus: 'Sanitation, nail anatomy, and basic tool handling.',
      labCompetencies: [
        'Demonstrate sanitation protocols',
        'Identify nail structures and disorders',
        'Handle tools safely',
      ],
    },
    {
      phase: 2,
      title: 'Core Services',
      weeks: 'Core service competency development',
      focus: 'Manicure, pedicure, gel, and acrylic services.',
      labCompetencies: [
        'Perform manicure and pedicure',
        'Apply gel enhancements',
        'Apply acrylic enhancements',
      ],
    },
    {
      phase: 3,
      title: 'Advanced & Licensing',
      weeks: 'Advanced competencies and licensing preparation',
      focus: 'Nail art, advanced techniques, and exam prep.',
      labCompetencies: [
        'Execute nail art designs',
        'Pass practice exams',
        'Submit licensing application',
      ],
    },
  ],
  credentialPipeline: [
    {
      training: 'Competency-based Nail Technician Apprenticeship',
      certification: 'Indiana Nail Technician License',
      certBody: 'Indiana Professional Licensing Agency',
      jobRole: 'Licensed Nail Technician',
    },
  ],
  laborMarket: {
    medianSalary: 33400,
    salaryRange: '$18,000–$80,000+',
    growthRate: '10% (faster than average)',
    source: 'U.S. Bureau of Labor Statistics',
    sourceYear: 2024,
    region: 'Indianapolis-Carmel-Anderson MSA',
  },
  careers: [
    { title: 'Nail Technician', salary: '$25,000–$40,000' },
    { title: 'Senior Nail Tech', salary: '$35,000–$55,000' },
    { title: 'Salon Owner', salary: '$45,000–$80,000+' },
  ],
  cta: {
    applyHref: '/apply?program=nail-technician-apprenticeship',
    requestInfoHref: '/programs/nail-technician-apprenticeship/request-info',
    careerConnectHref:
      'https://www.indianacareerconnect.com/jobs/search?q=nail+technician&location=Indiana',
    advisorHref: '/contact',
    courseHref: '/programs/nail-technician-apprenticeship',
  },
  admissionRequirements: [
    '16 years or older',
    'High school diploma or GED (or actively pursuing)',
    'Interest in nail technology career',
  ],
  equipmentIncluded: 'Students provide personal tools and supplies unless their written enrollment terms expressly include them.',
  modality: 'In-person — supervised training in a licensed salon',
  facilityInfo: 'Partner salons in Indianapolis area',
  employerPartners: ['Licensed nail salons in Indianapolis area'],
  pricingIncludes: [
    '19 verified occupational competencies',
    '210 required related-instruction hours',
    'Related instruction',
    'Infection control certification',
    'CPR/First Aid',
    'Licensing exam prep',
  ],
  paymentTerms:
    'Tuition is self-pay only. Review the current published total, initial invoice, remaining installments, and any separately approved financing before payment.',
  faqs: [
    {
      question: 'How long does it take?',
      answer: 'Progress is competency-based. Completion requires 19 verified occupational competencies and 210 related-instruction hours; calendar time varies by apprentice and host site.',
    },
    {
      question: 'Do I get paid?',
      answer: 'Yes. Apprentices are employees of the host salon and are paid under the signed Appendix A wage schedule: starting pay is $7.50/hour (mentor rate $15.00/hour), rising to $8.00 at 4 completed competencies, $8.50 at 8, $9.00 at 12, $10.00 at 16, and $15.00 at all 19 competencies. The probationary period is 500 hours and the apprentice-to-mentor ratio is 1:1.',
    },
  ],
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'Nail Technician Apprenticeship' },
  ],
  metaTitle: 'Nail Technician Apprenticeship | Elevate for Humanity',
  metaDescription:
    'Registered competency-based Manicurist apprenticeship with 19 verified competencies, 210 related-instruction hours, supervised host-site practice, and Indiana licensing preparation.',


  funding: {
    wioa_eligible: false,
    fssa_eligible: false,
    wrg_eligible: false,
    jobReadyIndyEligible: false,
    fundingNotes: 'Apprenticeship enrollment is self-pay only.',
  },
};
