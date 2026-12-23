import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { canonicalCertiportCode, certiportCodesForProgram, PROGRAM_CERTIPORT_MAP } from './certiport-exam-policy';
export { PROGRAM_CERTIPORT_MAP } from './certiport-exam-policy';
// lib/partners/certiport.ts
// Certiport (Pearson VUE) — Portal/Link-Based Integration
//
// Certiport does NOT have a public REST API.
// Exams are delivered via Compass testing software at authorized testing centers.
// Integration is link-based: students are directed to the Certiport portal,
// vouchers are purchased by admin, and results are recorded by proctors.
//
// Elevate for Humanity is a registered CATC (Certiport Authorized Testing Center).
// Location: 120 Market St, Suite 930, Indianapolis, IN 46204

export const CERTIPORT_CATC_ADDRESS = '120 Market St, Suite 930, Indianapolis, IN 46204';
//
// Actual flow:
//   1. Admin purchases exam vouchers via Certiport portal
//   2. Voucher code is stored in our DB and assigned to student
//   3. Student arrives at testing center for proctored exam
//   4. Proctor launches Compass software on testing workstation
//   5. Student takes exam using voucher code
//   6. Results appear in Certiport portal (pass/fail + score)
//   7. Proctor/admin records result in our LMS via credential capture UI

export const CERTIPORT_PORTAL_URL = 'https://certiport.pearsonvue.com';
export const CERTIPORT_SUPPORT_URL = 'https://certiport.pearsonvue.com/Support';
export const CERTIPORT_CATC_URL = 'https://certiport.pearsonvue.com/Certifications/CATC';

export type CertiportExamStatus =
  | 'voucher_assigned'
  | 'scheduled'
  | 'in_progress'
  | 'passed'
  | 'failed'
  | 'expired'
  | 'cancelled';

export interface CertiportVoucher {
  voucherCode: string;
  examCode: string;
  examName: string;
  assignedTo: string; // student user ID
  assignedAt: string; // ISO date
  expiresAt: string; // ISO date — vouchers expire
  status: CertiportExamStatus;
  score?: number;
  passingScore?: number;
  completedAt?: string;
  proctorId?: string;
  notes?: string;
}

/**
 * Available Certiport certification exams.
 * These are the exams Elevate is authorized to proctor as a CATC.
 */
export const CERTIPORT_EXAMS = {
  // Microsoft Office Specialist
  'MOS-WORD-ASSOC': {
    name: 'Microsoft Office Specialist: Word (Associate)',
    category: 'Microsoft Office',
    passingScore: 700,
  },
  'MOS-WORD-EXPERT': {
    name: 'Microsoft Office Specialist: Word (Expert)',
    category: 'Microsoft Office',
    passingScore: 700,
  },
  'MOS-EXCEL-ASSOC': {
    name: 'Microsoft Office Specialist: Excel (Associate)',
    category: 'Microsoft Office',
    passingScore: 700,
  },
  'MOS-EXCEL-EXPERT': {
    name: 'Microsoft Office Specialist: Excel (Expert)',
    category: 'Microsoft Office',
    passingScore: 700,
  },
  'MOS-POWERPOINT': {
    name: 'Microsoft Office Specialist: PowerPoint',
    category: 'Microsoft Office',
    passingScore: 700,
  },
  'MOS-OUTLOOK': {
    name: 'Microsoft Office Specialist: Outlook',
    category: 'Microsoft Office',
    passingScore: 700,
  },
  'MOS-ACCESS': {
    name: 'Microsoft Office Specialist: Access',
    category: 'Microsoft Office',
    passingScore: 700,
  },

  // IC3 Digital Literacy
  'IC3-COMPUTING': {
    name: 'IC3 Digital Literacy: Computing Fundamentals',
    category: 'Digital Literacy',
    passingScore: 700,
  },
  'IC3-APPS': {
    name: 'IC3 Digital Literacy: Key Applications',
    category: 'Digital Literacy',
    passingScore: 700,
  },
  'IC3-ONLINE': {
    name: 'IC3 Digital Literacy: Living Online',
    category: 'Digital Literacy',
    passingScore: 700,
  },

  // Entrepreneurship & Small Business
  'ESB-V2-US': {
    name: 'Entrepreneurship and Small Business (ESB) U.S. v.2',
    category: 'Business',
    passingScore: null,
  },
  ESB: {
    name: 'Entrepreneurship and Small Business (ESB)',
    category: 'Business',
    passingScore: 700,
  },

  // IT Specialist
  'ITS-PYTHON': { name: 'IT Specialist: Python', category: 'IT', passingScore: 700 },
  'ITS-JAVA': { name: 'IT Specialist: Java', category: 'IT', passingScore: 700 },
  'ITS-HTML-CSS': { name: 'IT Specialist: HTML & CSS', category: 'IT', passingScore: 700 },
  'ITS-JAVASCRIPT': { name: 'IT Specialist: JavaScript', category: 'IT', passingScore: 700 },
  'ITS-NETWORKING': { name: 'IT Specialist: Networking', category: 'IT', passingScore: 700 },
  'ITS-CYBERSECURITY': { name: 'IT Specialist: Cybersecurity', category: 'IT', passingScore: 700 },

  // Internal codes align with existing partner_exam_code values.
  ICBP: {
    name: 'Intuit Certified Bookkeeping Professional',
    category: 'Business',
    passingScore: null, // No verified provider cut score in this review.
  },
  QBOCU: {
    name: 'Intuit QuickBooks Online Certified User',
    category: 'Business',
    passingScore: null, // Do not convert the school readiness percentage into a vendor score.
  },
  // Legacy identities retained for historical reads; not new program targets.
  'QB-DESKTOP': {
    name: 'Intuit QuickBooks Certified User: Desktop',
    category: 'Business',
    passingScore: 700,
  },
  'QB-ONLINE': {
    name: 'Intuit QuickBooks Certified User: Online',
    category: 'Business',
    passingScore: 700,
  },
} as const;

export type CertiportExamCode = keyof typeof CERTIPORT_EXAMS;

/**
 * Returns the Certiport portal link.
 * This is the only "integration" — a link to the portal where
 * admins manage vouchers and view results.
 */
export function getCertiportPortalLink(): string {
  return CERTIPORT_PORTAL_URL;
}

/**
 * Get exam details by code.
 */
export function getExamDetails(examCode: CertiportExamCode) {
  const code = canonicalCertiportCode(examCode) as CertiportExamCode;
  return Object.hasOwn(CERTIPORT_EXAMS, code) ? CERTIPORT_EXAMS[code] : null;
}

/**
 * Get all exams for a category (e.g., 'Microsoft Office', 'IT', 'Business').
 */
export function getExamsByCategory(category: string) {
  return Object.entries(CERTIPORT_EXAMS)
    .filter(([, exam]) => exam.category === category)
    .map(([code, exam]) => ({ code, ...exam }));
}

/**
 * Get all available exam categories.
 */
export function getExamCategories(): string[] {
  const categories = new Set(Object.values(CERTIPORT_EXAMS).map((exam) => exam.category));
  return Array.from(categories).sort();
}

/**
 * Returns Certiport exam codes for a given program slug.
 * Returns an empty array if the program has no Certiport exams.
 */
export function getCertiportExamsForProgram(programSlug: string): string[] {
  return certiportCodesForProgram(programSlug);
}

/**
 * Returns true if a program has at least one Certiport exam.
 */
export function hasCertiportExam(programSlug: string): boolean {
  return certiportCodesForProgram(programSlug).length > 0;
}

/**
 * Returns all programs that use a specific Certiport exam code.
 */
export function getProgramsForExam(examCode: string): string[] {
  return Object.entries(PROGRAM_CERTIPORT_MAP)
    .filter(([, codes]) => codes.includes(canonicalCertiportCode(examCode)))
    .map(([slug]) => slug);
}

/**
 * Build a context string for injection into the course builder AI prompt.
 * Describes the Certiport exam objectives so the AI generates aligned content.
 */
export function getCertiportContextForCourse(examCode: string): string {
  const exam = getExamDetails(examCode as CertiportExamCode);
  if (!exam) return '';

  return `
## Certiport Exam Alignment: ${exam.name}

This course should prepare learners for the ${exam.name} certification exam.
- Exam category: ${exam.category}
${exam.passingScore == null ? '- Passing score: confirm the current issuer threshold.' : `- Passing score: ${exam.passingScore} / 1000`}
- Administered by: Certiport (Pearson VUE) at authorized testing centers
- ${PLATFORM_DEFAULTS.orgName} is a registered CATC — students can test on-site

Ensure all lesson content, quiz questions, and learning objectives align with
the official ${exam.name} exam objectives. Use practical, hands-on examples
that reflect real workplace tasks covered by this certification.
`.trim();
}

/**
 * Build a combined context string for all Certiport exams associated with a program.
 * Used by the orchestrator when no specific examCode is provided but a programSlug is known.
 */
export function getCertiportContextForProgram(programSlug: string): string {
  const codes = getCertiportExamsForProgram(programSlug);
  if (codes.length === 0) return '';
  return codes
    .map((code) => getCertiportContextForCourse(code))
    .filter(Boolean)
    .join('\n\n');
}
