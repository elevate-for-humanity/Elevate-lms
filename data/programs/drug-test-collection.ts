/**
 * Drug Test Collection — specimen collector training program page.
 *
 * Facts established with the owner, December 24, 2026:
 * - The program teaches drug test / specimen collection: DOT urine
 *   collection under 49 CFR Part 40, including the collector
 *   qualification training and initial proficiency demonstration of
 *   49 CFR 40.33 (qualification training plus five consecutive
 *   error-free mock collections, monitored and attested in writing).
 * - The program files under the occupation Phlebotomists
 *   (SOC 31-9097.00): Indiana Top Jobs has no standalone collector
 *   occupation; specimen collection is a core duty of Phlebotomists
 *   and "Urine Drug Screen" is a listed booster certification there.
 *   Phlebotomists carries a statewide Indiana Top Jobs ranking of 3
 *   (DWD Top Jobs Rankings workbook, 2025 Q4) — the threshold at
 *   which an occupation is ETPL-eligible.
 * - Industry credential: DATIA Certified Professional Collector (CPC).
 * - Price RULED by the owner, December 24, 2026: $4,500 total —
 *   Tuition $3,900 / Books $100 / Supplies & Materials $250 /
 *   Tools & Equipment $50 / Certification Testing $150 / Other $50,
 *   with the Certificate of Completion at $0 and certification
 *   testing included in the price. The entry in
 *   lib/programs/program-pricing.ts is the ruled price source.
 * - Training length: 32 program training hours under the program's
 *   own curriculum (26 hours classroom instruction + 6 hours
 *   supervised collection laboratory). No fixed calendar term is
 *   published; cohort schedules are set at enrollment.
 *
 * What the sources do NOT state and this file therefore does NOT
 * invent: no wage rates (never published for this program), and no
 * workforce-funding claim for the program itself — the occupation's
 * Top Jobs ranking makes the occupation ETPL-eligible, but the
 * program claims no funding until its own listing is approved.
 * Elevate does not participate in Title IV federal student aid.
 */
import type { ProgramSchema } from '@/lib/programs/program-schema';

export const DRUG_TEST_COLLECTION: ProgramSchema = {
  slug: 'drug-test-collection',
  title: 'Drug Test Collection',
  subtitle:
    'Specimen collector training built on 49 CFR Part 40: DOT urine collection procedures, chain of custody, and the five error-free mock collections a collector must pass — preparing students for the DATIA Certified Professional Collector (CPC) credential under the Phlebotomists occupation (SOC 31-9097.00).',
  sector: 'healthcare',
  category: 'Healthcare',
  programType: 'certification',
  heroImage: '/images/programs/drug-test-collection-documentation-illustration.svg',
  heroImageAlt: 'Illustration of unused sample collection supplies and anonymous documentation on a training tray',
  deliveryMode: 'hybrid',
  deliveredBy: 'Elevate',
  // Short-format program measured in training hours, not calendar
  // weeks. Zero means unspecified; public duration copy uses the
  // verified 32 program training hours from the program curriculum.
  durationWeeks: 0,
  hoursPerWeekMin: 16,
  hoursPerWeekMax: 32,
  hoursBreakdown: {
    modules: [
      { label: 'Collector qualification training (49 CFR 40.33)', hours: 26 },
      { label: 'Mock collections and proficiency demonstration', hours: 6 },
    ],
  },
  schedule:
    '32 program training hours of classroom instruction and supervised collection laboratory. Cohort schedules are set at enrollment; the mock collections and proficiency demonstration are completed in person.',
  cohortSize: 'Varies by cohort',
  fundingStatement:
    'Total program price is $4,500. Certification testing is included in the price, and the Certificate of Completion is issued at no charge. Elevate for Humanity does not participate in Title IV federal student aid funding.',
  selfPayCost: '$4,500',
  fundingOptions: ['self_pay'],
  badge: 'Quick Credential',
  badgeColor: 'blue',
  credentials: [
    {
      name: 'Certified Professional Collector (CPC)',
      issuer: 'Drug and Alcohol Testing Industry Association (DATIA)',
      description:
        'Industry credential for specimen collectors. The program curriculum covers the collector qualification training subjects in 49 CFR 40.33(b) and the initial proficiency demonstration in 49 CFR 40.33(c). Certification testing is included in the program price.',
    },
    {
      name: 'Certificate of Completion',
      issuer: 'Elevate for Humanity',
      description:
        'Awarded on completion of the program, including the five consecutive error-free mock collections attested in writing. The Certificate of Completion costs $0.',
    },
  ],
  outcomes: [
    {
      statement: 'Perform a complete DOT urine collection following 49 CFR Part 40 procedures',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Complete the Federal Custody and Control Form and maintain an unbroken chain of custody',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Set up and secure a collection site that meets Part 40 requirements',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Handle problem collections — shy bladder, refusals, and direct observation — with correct documentation',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Identify fatal and correctable flaws and apply the correct correction procedure',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Complete five consecutive error-free mock collections, monitored and attested in writing',
      assessedAt: 'Program completion',
    },
  ],
  careerPathway: [
    {
      title: 'Specimen Collector Trainee',
      timeframe: 'During training',
      requirements: 'Enrolled in the program',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Drug Test Collector',
      timeframe: 'After program completion',
      requirements: 'Certificate of Completion and CPC credential',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Specimen Collection Technician',
      timeframe: 'As professional experience develops',
      requirements: 'Collector experience at a collection site or clinic',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Collection Site Lead',
      timeframe: 'As professional experience and responsibility develop',
      requirements: 'Experience supervising collection operations',
      salaryRange: 'Varies by employer',
    },
  ],
  weeklySchedule: [
    {
      week: 'Training stage 1',
      title: 'Part 40 Foundations',
      competencyMilestone: 'Explain the DOT testing system, the collector role, and collection site requirements',
    },
    {
      week: 'Training stage 2',
      title: 'The Collection Procedure',
      competencyMilestone: 'Complete the Federal CCF and perform the step-by-step urine collection procedure',
    },
    {
      week: 'Training stage 3',
      title: 'Problem Collections & Integrity',
      competencyMilestone: 'Document shy bladder and refusal scenarios and correct collection flaws',
    },
    {
      week: 'Training stage 4',
      title: 'Proficiency Demonstration',
      competencyMilestone: 'Pass five consecutive error-free mock collections with written attestation',
    },
  ],
  curriculum: [
    {
      title: 'The DOT Drug Testing System and 49 CFR Part 40',
      topics: [
        'How DOT drug testing works: employers, collection sites, laboratories, MROs',
        'The structure of 49 CFR Part 40 and the DOT agency rules',
        'The DOT Urine Specimen Collection Procedures Guidelines',
      ],
    },
    {
      title: 'The Collector: Roles, Responsibilities, and Qualification',
      topics: [
        'Who may collect urine specimens (49 CFR 40.31)',
        'Collector training requirements (49 CFR 40.33)',
        'Training and qualification documentation',
      ],
    },
    {
      title: 'Collection Site Requirements, Security, and Integrity',
      topics: [
        'Designated collection site requirements',
        'Securing the site against tampering',
        'Collection supplies, kits, and CCF stock',
      ],
    },
    {
      title: 'The Federal Custody and Control Form',
      topics: [
        'The Federal CCF, step by step',
        'Specimen bottle seals, labels, and the security bag',
        'Chain of custody and record retention',
      ],
    },
    {
      title: 'DOT Urine Collection Procedures, Step by Step',
      topics: [
        'Donor identification, instructions, and belongings',
        'The collection and the temperature check',
        'Sealing and initialing the specimen in the donor\u2019s presence',
        'Split specimens and laboratory shipment',
      ],
    },
    {
      title: 'Problem Collections: Shy Bladder, Refusals, and Direct Observation',
      topics: [
        'Insufficient volume (\u201cshy bladder\u201d) procedure and documentation',
        'Refusals to test and how to document them',
        'Direct observation and monitored collections',
      ],
    },
    {
      title: 'Specimen Integrity, Fatal Flaws, and Correctable Flaws',
      topics: [
        'Signs of tampering, substitution, and adulteration',
        'Fatal flaws that cancel a test',
        'Correctable flaws and correction procedures',
      ],
    },
    {
      title: 'Mock Collections and Initial Proficiency Demonstration',
      topics: [
        'Supervised practice collections in the collection laboratory',
        'The five required error-free mock collections (49 CFR 40.33(c))',
        'Monitor evaluation and written attestation',
      ],
    },
    {
      title: 'Breath Alcohol Testing Overview',
      topics: [
        'Alcohol testing under Part 40, Subpart J',
        'STT and BAT roles',
        'Screening and confirmation tests and the Alcohol Testing Form',
      ],
    },
    {
      title: 'Non-DOT Collections: Urine, Hair, and Oral Fluid',
      topics: [
        'Non-DOT urine collections and employer panels',
        'Hair specimen collection and chain of custody',
        'Oral fluid collection and DOT qualification (49 CFR 40.35)',
      ],
    },
    {
      title: 'Privacy, Professionalism, Records, and Staying Qualified',
      topics: [
        'Donor privacy, dignity, and professional conduct',
        'Confidentiality of test information',
        'Refresher training every five years and error correction training (49 CFR 40.33)',
      ],
    },
  ],
  complianceAlignment: [
    {
      standard: '49 CFR Part 40 — Collector Qualification (49 CFR 40.33)',
      description:
        'Curriculum built on the qualification training subjects in 49 CFR 40.33(b) and the initial proficiency demonstration in 49 CFR 40.33(c): five consecutive error-free mock collections — two uneventful, one insufficient quantity, one temperature out of range, and one refusal to sign the CCF and initial the seal — monitored and attested in writing.',
    },
    {
      standard: 'Indiana Top Jobs — Phlebotomists (SOC 31-9097.00)',
      description:
        'The program files under Phlebotomists, the occupation Indiana Top Jobs lists for specimen collection work, with "Urine Drug Screen" as a booster certification. Phlebotomists carries a statewide Top Jobs ranking of 3 (DWD Top Jobs Rankings workbook, 2025 Q4) — the threshold at which an occupation is ETPL-eligible.',
    },
  ],
  trainingPhases: [
    {
      phase: 1,
      title: 'Foundations',
      weeks: 'Classroom instruction',
      focus: 'The DOT testing system, the collector role and qualification, and collection site requirements.',
      labCompetencies: [
        'Explain Part 40 and the collector\u2019s responsibilities',
        'Set up and secure a compliant collection site',
        'Complete the Federal Custody and Control Form accurately',
      ],
    },
    {
      phase: 2,
      title: 'Collection Practice',
      weeks: 'Classroom and supervised collection laboratory',
      focus: 'The step-by-step urine collection procedure, problem collections, and specimen integrity.',
      labCompetencies: [
        'Perform the complete collection procedure in order',
        'Document shy bladder, refusal, and direct observation scenarios',
        'Identify and correct fatal and correctable flaws',
      ],
    },
    {
      phase: 3,
      title: 'Proficiency & Credential',
      weeks: 'Supervised collection laboratory and certification testing',
      focus: 'The five error-free mock collections, breath alcohol and non-DOT collection overviews, and CPC certification testing.',
      labCompetencies: [
        'Pass five consecutive error-free mock collections with written attestation',
        'Describe breath alcohol testing roles and non-DOT collection types',
        'Sit for the Certified Professional Collector examination',
      ],
    },
  ],
  credentialPipeline: [
    {
      training: 'Drug Test Collection — 32 program training hours',
      certification: 'Certified Professional Collector (CPC)',
      certBody: 'Drug and Alcohol Testing Industry Association (DATIA)',
      jobRole: 'Drug Test Collector',
    },
  ],
  laborMarket: {
    medianSalary: 0,
    salaryRange: 'Varies by employer',
    growthRate: 'Contact admissions for current local labor-market information',
    source: 'No labor-market source is recorded for this program yet',
    sourceYear: 2026,
    region: 'National',
  },
  careers: [
    { title: 'Drug Test Collector', salary: 'Varies by employer' },
    { title: 'Specimen Collection Technician', salary: 'Varies by employer' },
    { title: 'Collection Site Technician', salary: 'Varies by employer' },
  ],
  cta: {
    applyHref: '/apply?program=drug-test-collection',
    requestInfoHref: '/programs/drug-test-collection/request-info',
    advisorHref: '/contact',
    courseHref: '/programs/drug-test-collection',
  },
  programDescription: [
    'Drug Test Collection trains specimen collectors for DOT and non-DOT drug testing, built directly on 49 CFR Part 40. Students complete the collector qualification training of 49 CFR 40.33 — collection procedures, the Federal Custody and Control Form, collection site requirements, shy bladder and refusal procedures, and fatal and correctable flaws — and then prove proficiency with the five consecutive error-free mock collections Part 40 requires, monitored and attested in writing. Breath alcohol testing and non-DOT urine, hair, and oral fluid collections are covered as well.',
    'The program files under the occupation Phlebotomists (SOC 31-9097.00), which carries an Indiana Top Jobs ranking of 3 — the ETPL-eligibility threshold for an occupation — and prepares students for the DATIA Certified Professional Collector (CPC) credential. The total program price is $4,500: certification testing is included in the price, and the Elevate Certificate of Completion is issued at $0. Elevate for Humanity does not participate in Title IV federal student aid funding.',
  ],
  admissionRequirements: [
    'High school diploma or GED (or actively pursuing)',
    'Interest in a healthcare or occupational testing career',
    'Ability to follow detailed federal procedures exactly as written',
  ],
  equipmentIncluded:
    'Training collection supplies, materials, and practice collection kits are included in the program price (see the published cost breakdown).',
  modality: 'Hybrid — classroom instruction with in-person supervised mock collections and proficiency demonstration',
  employerPartners: ['Contact admissions for current employer partners'],
  pricingIncludes: [
    '32 program training hours of collector qualification training',
    'Five consecutive error-free mock collections with written proficiency attestation (49 CFR 40.33(c))',
    'Certification testing for the DATIA Certified Professional Collector (CPC) credential — included in the price',
    'Certificate of Completion from Elevate for Humanity ($0)',
  ],
  paymentTerms:
    'Total program price is $4,500 (Tuition $3,900 / Books $100 / Supplies & Materials $250 / Tools & Equipment $50 / Certification Testing $150 / Other $50). Certification testing is included in the price and the Certificate of Completion costs $0. Contact admissions for payment options.',
  faqs: [
    {
      question: 'How long does it take?',
      answer:
        'The program is 32 training hours of classroom instruction and supervised collection laboratory, including the five required mock collections. Cohort schedules are set at enrollment.',
    },
    {
      question: 'What credential do I earn?',
      answer:
        'The program prepares you for the DATIA Certified Professional Collector (CPC) credential, and you complete the collector qualification training and proficiency demonstration required by 49 CFR 40.33. You also receive an Elevate for Humanity Certificate of Completion at no charge.',
    },
    {
      question: 'How much does it cost?',
      answer:
        'The total program price is $4,500. Certification testing is included in the price, and the Certificate of Completion costs $0.',
    },
    {
      question: 'Is this program WIOA funded?',
      answer:
        'No workforce-funding claim is made for this program. The occupation it trains for — Phlebotomists (SOC 31-9097.00) — carries an Indiana Top Jobs ranking of 3, the ETPL-eligibility threshold for an occupation; any funding must be verified in writing before it is described as approved. Elevate does not participate in Title IV federal student aid.',
    },
  ],
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'Drug Test Collection' },
  ],
  metaTitle: 'Drug Test Collection | Elevate for Humanity',
  metaDescription:
    'Specimen collector training built on 49 CFR Part 40: DOT urine collection, chain of custody, five error-free mock collections, and the DATIA Certified Professional Collector (CPC) credential. Total price $4,500, testing included.',
  funding: {
    fssa_eligible: false,
    wioa_eligible: false,
    wrg_eligible: false,
    jobReadyIndyEligible: false,
    fundingNotes:
      'Enrollment is self-pay at the owner-ruled total price of $4,500. The occupation this program trains for — Phlebotomists (SOC 31-9097.00) — carries an Indiana Top Jobs ranking of 3, the ETPL-eligibility threshold for an occupation; no workforce-funding claim is made for this program until its own listing is approved. Elevate does not participate in Title IV federal student aid.',
  },
};
