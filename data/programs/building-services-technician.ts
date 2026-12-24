/**
 * Building Services Technician — registered apprenticeship program page.
 *
 * Source of truth: the sponsor's U.S. DOL RAPIDS 2.0 record, observed
 * December 24, 2026 — Building Services Technician (0688CB) V1,
 * Competency-Based, status Registered under sponsor 2Exclusive LLC-S
 * (RAPIDS registration 2025-IN-132301): 6,000-hour term, 500-hour
 * probationary period, and 432 hours of related instruction delivered by
 * the sponsor as RTI provider. The occupation detail on the sponsor record
 * reads "MULTI-STORY WINDOW/BUILD".
 *
 * What the source does NOT state and this file therefore does NOT invent:
 * no tuition (the program has no entry in lib/programs/program-pricing.ts,
 * the single ruled price source, so the page uses the registry's
 * unset-price pattern), no journeyworker wage rates (never published),
 * and no workforce-funding claim (the program is not on the verified
 * funding allowlist in lib/programs/funding-registry.ts, so enrollment is
 * presented as self-pay only).
 *
 * Curriculum module titles follow Elevate's own Building Services
 * Technician course blueprint (lib/curriculum/blueprints/building-services.ts).
 */
import type { ProgramSchema } from '@/lib/programs/program-schema';

export const BUILDING_SERVICES_TECHNICIAN: ProgramSchema = {
  slug: 'building-services-technician',
  title: 'Building Services Technician Apprenticeship',
  subtitle:
    'Registered Building Services Technician apprenticeship (occupation 0688CB): a competency-based 6,000-hour term with 432 hours of related instruction and supervised host-site training in the care, upkeep, and repair of multi-story buildings.',
  sector: 'skilled-trades',
  category: 'Building Services',
  programType: 'apprenticeship',
  heroImage: '/images/pages/plumbing-pipes.webp',
  heroImageAlt: 'Building services technician repairing commercial building plumbing pipework',
  deliveryMode: 'in-person',
  deliveredBy: 'Partner',
  // No fixed calendar term is approved for the competency-based standard.
  // Zero means unspecified; public duration copy uses the verified
  // 6,000-hour term and 432 RTI hours from the RAPIDS record.
  durationWeeks: 0,
  hoursPerWeekMin: 30,
  hoursPerWeekMax: 40,
  hoursBreakdown: {
    modules: [{ label: 'Related instruction (RTI)', hours: 432 }],
  },
  schedule:
    'Competency-based progression through the 6,000-hour registered term, with 432 required RTI hours and supervised host-site practice. Work hours are documented as training evidence.',
  cohortSize: 'Varies by host employer',
  fundingStatement:
    'Tuition has not been set for this program yet. Contact admissions for current tuition and payment options.',
  selfPayCost: 'Contact admissions',
  fundingOptions: ['self_pay'],
  badge: 'Earn & Learn',
  badgeColor: 'purple',
  credentials: [
    {
      name: 'Building Services Technician Certificate',
      issuer: 'Elevate for Humanity',
      description:
        'Awarded on completion of the competency-based apprenticeship term and all required related instruction.',
    },
  ],
  outcomes: [
    {
      statement: 'Apply workplace safety protocols for building services work, including multi-story building environments',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Perform preventive maintenance inspections and follow a maintenance schedule',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Handle building HVAC, electrical, and plumbing system basics under supervision',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Manage work orders and communicate professionally with building occupants and supervisors',
      assessedAt: 'Program completion',
    },
    {
      statement: 'Complete 432 hours of related instruction alongside the 6,000-hour competency-based term',
      assessedAt: 'Program completion',
    },
  ],
  careerPathway: [
    {
      title: 'Building Services Apprentice',
      timeframe: 'During supervised apprenticeship',
      requirements: 'Enrolled in apprenticeship',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Building Services Technician',
      timeframe: 'After program completion',
      requirements: 'Building Services Technician Certificate',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Facilities Maintenance Technician',
      timeframe: 'As professional experience develops',
      requirements: 'Completion record and host-site experience',
      salaryRange: 'Varies by employer',
    },
    {
      title: 'Maintenance Supervisor',
      timeframe: 'As professional experience and responsibility develop',
      requirements: 'Experience supervising building services work',
      salaryRange: 'Varies by employer',
    },
  ],
  weeklySchedule: [
    {
      week: 'Competency stage 1',
      title: 'Orientation & Safety Fundamentals',
      competencyMilestone: 'Demonstrate workplace safety protocols and identify building equipment',
    },
    {
      week: 'Competency stage 2',
      title: 'Building Systems Basics',
      competencyMilestone: 'Work with HVAC, electrical, and plumbing system fundamentals under supervision',
    },
    {
      week: 'Competency stage 3',
      title: 'Preventive Maintenance',
      competencyMilestone: 'Perform building inspections and follow preventive maintenance schedules',
    },
    {
      week: 'Competency stage 4',
      title: 'Work Orders & Completion',
      competencyMilestone: 'Manage work orders, communicate with occupants, and complete the final examination',
    },
  ],
  curriculum: [
    {
      title: 'Program Orientation & Safety Fundamentals',
      topics: [
        'Welcome to Building Services Technology',
        'Workplace Safety Fundamentals',
        'Introduction to Building Equipment',
      ],
    },
    {
      title: 'HVAC Systems Basics',
      topics: ['HVAC System Overview', 'Thermostats and Controls', 'Indoor Air Quality'],
    },
    {
      title: 'Electrical Systems',
      topics: ['Electrical Fundamentals', 'Circuit Breakers and Panels'],
    },
    {
      title: 'Plumbing Systems',
      topics: ['Plumbing System Overview', 'Basic Leak Repair'],
    },
    {
      title: 'Preventive Maintenance',
      topics: [
        'Preventive Maintenance Fundamentals',
        'Building Inspection Procedures',
        'Maintenance Scheduling',
      ],
    },
    {
      title: 'Customer Service & Communication',
      topics: ['Professional Communication', 'Work Order Management', 'Customer Service Scenarios'],
    },
    {
      title: 'Final Examination',
      topics: ['Building Services Technician Final Exam'],
    },
  ],
  complianceAlignment: [
    {
      standard: 'DOL Registered Apprenticeship — Occupation 0688CB',
      description:
        'Building Services Technician (0688CB) V1, Competency-Based, shown as Registered on the sponsor record of 2Exclusive LLC-S (RAPIDS registration 2025-IN-132301): 6,000-hour term, 500-hour probationary period, 432 hours of related instruction.',
    },
  ],
  trainingPhases: [
    {
      phase: 1,
      title: 'Foundations',
      weeks: 'Foundational competency development',
      focus: 'Safety fundamentals, building equipment, and workplace protocols.',
      labCompetencies: [
        'Demonstrate safety protocols',
        'Identify building equipment and systems',
        'Follow workplace safety procedures',
      ],
    },
    {
      phase: 2,
      title: 'Building Systems',
      weeks: 'Core systems competency development',
      focus: 'HVAC, electrical, and plumbing system basics with supervised practice.',
      labCompetencies: [
        'Work with HVAC controls and air quality checks',
        'Handle electrical fundamentals safely',
        'Perform basic plumbing repairs under supervision',
      ],
    },
    {
      phase: 3,
      title: 'Maintenance Operations',
      weeks: 'Preventive maintenance and service completion',
      focus: 'Inspections, maintenance scheduling, work orders, and the final examination.',
      labCompetencies: [
        'Complete building inspection procedures',
        'Manage work orders end to end',
        'Pass the final examination',
      ],
    },
  ],
  credentialPipeline: [
    {
      training: 'Competency-based Building Services Technician Apprenticeship',
      certification: 'Building Services Technician Certificate',
      certBody: 'Elevate for Humanity',
      jobRole: 'Building Services Technician',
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
    { title: 'Building Services Technician', salary: 'Varies by employer' },
    { title: 'Facilities Maintenance Technician', salary: 'Varies by employer' },
    { title: 'Maintenance Supervisor', salary: 'Varies by employer' },
  ],
  cta: {
    applyHref: '/apply?program=building-services-technician',
    requestInfoHref: '/programs/building-services-technician/request-info',
    advisorHref: '/contact',
    courseHref: '/programs/building-services-technician',
  },
  programDescription: [
    'A competency-based registered apprenticeship for the Building Services Technician occupation (RAPIDS 0688CB), sponsored by 2Exclusive LLC-S doing business as Elevate for Humanity. The registered term is 6,000 hours with a 500-hour probationary period, combining supervised work at a host employer with 432 hours of related instruction provided by the sponsor.',
    'Training follows Elevate’s Building Services Technician curriculum: safety fundamentals, HVAC, electrical and plumbing system basics, preventive maintenance, and work-order and customer communication — the building care, upkeep, and repair work of multi-story buildings. Tuition has not been set for this program yet, and no workforce-funding claim is made for it; contact admissions for current tuition, host-site openings, and enrollment requirements.',
  ],
  admissionRequirements: [
    'High school diploma or GED (or actively pursuing)',
    'Interest in a building services and facilities maintenance career',
  ],
  equipmentIncluded:
    'Students provide personal tools and supplies unless their written enrollment terms expressly include them.',
  modality: 'In-person — supervised training at a host employer site, with related instruction from the sponsor',
  employerPartners: ['Contact admissions for current employer partners'],
  pricingIncludes: [
    '432 required related-instruction hours',
    'Competency-based occupational training under the registered standard',
    'Building Services Technician Certificate on completion',
  ],
  paymentTerms:
    'Tuition has not been set for this program yet. Contact admissions for current tuition and payment options.',
  faqs: [
    {
      question: 'How long does it take?',
      answer:
        'Progress is competency-based. The registered term is 6,000 hours with 432 hours of related instruction; calendar time varies by apprentice and host site.',
    },
    {
      question: 'Do I get paid?',
      answer:
        'Yes. Apprentices are employees of the host employer and receive wages during training.',
    },
    {
      question: 'How much does it cost?',
      answer:
        'Tuition has not been set for this program yet. Contact admissions for current tuition.',
    },
    {
      question: 'Is this program WIOA funded?',
      answer:
        'No workforce-funding claim is made for this program. Any sponsor or workforce funding must be verified in writing before it is described as approved.',
    },
  ],
  breadcrumbs: [
    { label: 'Home', href: '/' },
    { label: 'Programs', href: '/programs' },
    { label: 'Building Services Technician Apprenticeship' },
  ],
  metaTitle: 'Building Services Technician Apprenticeship | Elevate for Humanity',
  metaDescription:
    'Registered competency-based Building Services Technician apprenticeship (occupation 0688CB): 6,000-hour term, 432 hours of related instruction, and supervised host-site training in multi-story building care and repair.',
  funding: {
    fssa_eligible: false,
    wioa_eligible: false,
    wrg_eligible: false,
    jobReadyIndyEligible: false,
    fundingNotes:
      'Apprenticeship enrollment is self-pay only. Tuition has not been set for this program yet, and no workforce-funding claim is made.',
  },
};
