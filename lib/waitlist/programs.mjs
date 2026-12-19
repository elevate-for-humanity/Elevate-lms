/**
 * Single source for the general waitlist program list.
 *
 * The waitlist page and /api/waitlist previously kept separate lists and
 * disagreed: the API accepted cosmetology-apprenticeship, plumbing,
 * forklift, and fssa, but the page rendered "Program Not Found" for them;
 * names also drifted. Both surfaces now read this module.
 */
export const WAITLIST_PROGRAMS = Object.freeze({
  'barber-apprenticeship': {
    name: 'Barber Apprenticeship',
    description: 'Complete your Indiana DOL-registered barber apprenticeship and earn your license.',
    estimatedWait: '2–6 weeks',
  },
  'cosmetology-apprenticeship': {
    name: 'Cosmetology Apprenticeship',
    description: 'Indiana-registered cosmetology apprenticeship training toward your license.',
    estimatedWait: 'Varies by cohort',
  },
  'cna': {
    name: 'Certified Nursing Assistant (CNA)',
    description: 'Indiana state-approved CNA training with clinical rotations and on-site state exam.',
    estimatedWait: '2–4 weeks',
  },
  'hvac-technician': {
    name: 'HVAC Technician',
    description: 'EPA 608 certification and hands-on HVAC systems training.',
    estimatedWait: '2–4 weeks',
  },
  'medical-assistant': {
    name: 'Medical Assistant',
    description: 'Clinical and administrative medical assistant training with NHA certification prep.',
    estimatedWait: '2–6 weeks',
  },
  'phlebotomy': {
    name: 'Phlebotomy Technician',
    description: 'Venipuncture, specimen collection, and NHA CPT certification prep.',
    estimatedWait: '1–3 weeks',
  },
  'welding': {
    name: 'Welding Technology',
    description: 'MIG, TIG, and stick welding with AWS certification prep.',
    estimatedWait: '2–4 weeks',
  },
  'electrical': {
    name: 'Electrical Technician',
    description: 'Residential and commercial electrical with OSHA 10 certification.',
    estimatedWait: '2–6 weeks',
  },
  'plumbing': {
    name: 'Plumbing Technician',
    description: 'Residential and commercial plumbing training.',
    estimatedWait: 'Varies by cohort',
  },
  'forklift': {
    name: 'Forklift Operator',
    description: 'Forklift operation and safety certification training.',
    estimatedWait: 'Varies by cohort',
  },
  'fssa': {
    name: 'FSSA IMPACT',
    description: 'Waitlist for training coordinated with FSSA IMPACT / WorkOne case management.',
    estimatedWait: 'Varies by cohort',
  },
});

export const WAITLIST_PROGRAM_SLUGS = Object.freeze(Object.keys(WAITLIST_PROGRAMS));

export function isWaitlistProgram(slug) {
  return Object.hasOwn(WAITLIST_PROGRAMS, String(slug ?? ''));
}

export function waitlistProgramName(slug) {
  return WAITLIST_PROGRAMS[String(slug ?? '')]?.name ?? null;
}
