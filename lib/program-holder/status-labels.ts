/**
 * Shared human-facing labels for Program Holder surfaces.
 *
 * The Dec 7, 2026 holder sweep found raw internal codes printed to holders
 * in several places (document type slugs in the register, application
 * pipeline enums in Recruiting, program slugs and build codes on program
 * cards). Every holder-facing surface must render through these maps so a
 * code is labelled the same way everywhere, with a humanized fallback for
 * values the map does not know yet — never the raw code itself.
 */

const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  government_id: 'Government-issued photo ID',
  business_registration: 'Business registration',
  business_license: 'Business license',
  shop_license: 'Shop / facility license',
  insurance: 'General liability insurance certificate',
  w9: 'IRS Form W-9',
  ein_verification: 'EIN verification',
  training_plan: 'Program syllabus and training plan',
  hvac_training_plan: 'HVAC syllabus and training plan',
  syllabus: 'Program syllabus',
  epa_608: 'EPA Section 608 certification',
  hvac_license: 'HVAC license or instructor credential',
  profile_photo: 'Profile picture',
  company_logo: 'Company logo',
  provider_invoice: 'Provider invoice',
  textbook: 'Program textbook',
  lab_tracker: 'Student assignments tracker',
  student_photo: 'Student training photo',
  student_video: 'Student training video',
  employer_mou: 'Signed Memorandum of Understanding',
  mou: 'Memorandum of Understanding',
  supervisor_designation: 'Supervisor designation',
  ipla_packet: 'IPLA licensing packet',
  license: 'Professional license',
  accreditation: 'Accreditation',
  instructor_credentials: 'Instructor credentials',
  facility_photos: 'Training facility photos',
  other: 'Other document',
};

export function humanizeCode(value: unknown): string {
  const text = String(value ?? '').trim().replaceAll('_', ' ').replaceAll('-', ' ');
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function documentTypeLabel(documentType: unknown): string {
  const key = String(documentType ?? '').trim().toLowerCase();
  return DOCUMENT_TYPE_LABELS[key] || humanizeCode(key) || 'Program document';
}

const APPLICATION_STATUS_LABELS: Record<string, string> = {
  submitted: 'Submitted',
  applied: 'Applied',
  pending: 'Pending review',
  pending_admin_review: 'Pending Elevate review',
  pending_workone: 'Pending WorkOne review',
  pending_funding: 'Pending funding decision',
  in_review: 'In review',
  under_review: 'Under review',
  approved: 'Approved',
  voucher_pending: 'Voucher pending',
  enrolled: 'Enrolled',
  denied: 'Not approved',
  rejected: 'Not approved',
  withdrawn: 'Withdrawn',
};

export function applicationStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  return APPLICATION_STATUS_LABELS[key] || humanizeCode(key) || 'Status not recorded';
}

const ENROLLMENT_STATUS_LABELS: Record<string, string> = {
  applied: 'Applied',
  waitlisted: 'Waitlisted',
  onboarding: 'Onboarding',
  orientation: 'Orientation',
  enrolled: 'Enrolled',
  active: 'Active',
  in_progress: 'In progress',
  confirmed: 'Confirmed',
  funded: 'Funded',
  pending_funding_verification: 'Pending funding verification',
  payment_required: 'Payment required',
  suspended: 'Suspended',
  revoked: 'Revoked',
  withdrawn: 'Withdrawn',
  cancelled: 'Cancelled',
  completed: 'Completed',
  graduated: 'Graduated',
  placed: 'Placed',
  follow_up_6mo: 'Follow-up (6 months)',
  follow_up_12mo: 'Follow-up (12 months)',
};

/** The state a learner is in, read the same way admin reads it. */
export function enrollmentStatusLabel(row: {
  enrollment_state?: unknown;
  status?: unknown;
}): string {
  const key = String(row.enrollment_state || row.status || '')
    .trim()
    .toLowerCase();
  return ENROLLMENT_STATUS_LABELS[key] || humanizeCode(key) || 'Status not recorded';
}

const ASSIGNMENT_STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  approved: 'Approved',
  pending: 'Assignment pending',
  pending_approval: 'Pending approval',
  approved_pending_mou: 'Approved — MOU pending',
  inactive: 'Inactive',
  archived: 'Archived',
  removed: 'Removed',
};

export function assignmentStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  if (!key) return 'Assigned';
  return ASSIGNMENT_STATUS_LABELS[key] || humanizeCode(key);
}

const BUILD_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  queued: 'Queued',
  generating: 'Building',
  in_progress: 'Building',
  building: 'Building',
  ready: 'Ready',
  complete: 'Complete',
  completed: 'Complete',
  failed: 'Build failed',
  not_started: 'Not started',
};

export function buildStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  if (!key) return 'Not started';
  return BUILD_STATUS_LABELS[key] || humanizeCode(key);
}

const REVIEW_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  pending: 'Pending review',
  pending_review: 'Pending review',
  in_review: 'In review',
  approved: 'Approved',
  changes_requested: 'Changes requested',
};

export function reviewStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  if (!key) return 'Not recorded';
  return REVIEW_STATUS_LABELS[key] || humanizeCode(key);
}

/**
 * MOU version values are storage strings, not display text: approval
 * stamps look like "3.0-<holder id>" and signing flows use template
 * slugs like "barber-apprenticeship-host-site-pathway-2026-08". The
 * admin MOU list printed them raw in its Version column (Dec 7, 2026
 * admin sweep). Known shapes get a real label; anything else is
 * humanized, never the raw slug.
 */
export function mouVersionLabel(version: unknown): string {
  const key = String(version ?? '').trim().toLowerCase();
  if (!key) return '—';
  const numeric = key.match(/^(\d+\.\d+)/);
  if (numeric) return `Version ${numeric[1]}`;
  if (key.includes('universal')) return 'Universal Program Holder MOU';
  if (key.includes('host-site-pathway') || key.includes('host_site'))
    return 'Host Shop MOU';
  return humanizeCode(key.replace(/-\d{4}-\d{2}$/, ''));
}
