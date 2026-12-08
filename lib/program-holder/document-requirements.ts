import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { isApprovedDocument, type DocumentReview } from './document-review';

export const BUSINESS_REGISTRATION_GUIDANCE = 'Upload the official business registration, certificate of formation, or articles of organization for the legal entity named on your Program Holder agreement.';

export function programHolderRequirementStatus(documents: DocumentReview[], documentType: string) {
  const records = documents.filter(document => document.document_type === documentType);
  if (records.some(isApprovedDocument)) return 'approved';
  if (records.some(document => programHolderDocumentStatus(document) === 'pending')) return 'pending';
  return records.length ? 'rejected' : 'missing';
}

/** Document types accepted by POST /api/program-holder/documents/upload */
export const PROGRAM_HOLDER_UPLOAD_DOCUMENT_TYPES = [
  'business_license',
  'shop_license',
  'ein_verification',
  'employer_mou',
  'supervisor_designation',
  'ipla_packet',
  'syllabus',
  'license',
  'insurance',
  'accreditation',
  'instructor_credentials',
  'facility_photos',
  'mou',
  'hvac_license',
  'w9',
  'other',
] as const;

export type ProgramHolderUploadDocumentType =
  (typeof PROGRAM_HOLDER_UPLOAD_DOCUMENT_TYPES)[number];

export function isProgramHolderUploadDocumentType(
  value: string,
): value is ProgramHolderUploadDocumentType {
  return (PROGRAM_HOLDER_UPLOAD_DOCUMENT_TYPES as readonly string[]).includes(value);
}

export interface ProgramHolderDocumentRequirement {
  id: string;
  document_type: ProgramHolderUploadDocumentType;
  description: string;
  instructions: string;
  accepted_formats: string[];
  max_file_size: number;
  is_required?: boolean;
}

/** Static checklist — document_requirements has no program_holder role column in live schema. */
export const PROGRAM_HOLDER_DOCUMENT_REQUIREMENTS: ProgramHolderDocumentRequirement[] = [
  {
    id: 'business_license',
    document_type: 'business_license',
    description: 'Business License',
    instructions: 'Upload your current business license or registration.',
    accepted_formats: ['pdf', 'jpg', 'png'],
    max_file_size: 10485760,
    is_required: true,
  },
  {
    id: 'shop_license',
    document_type: 'shop_license',
    description: 'Shop / Facility License',
    instructions: 'Upload your current shop or facility operating license.',
    accepted_formats: ['pdf', 'jpg', 'png'],
    max_file_size: 10485760,
    is_required: true,
  },
  {
    id: 'ein_verification',
    document_type: 'ein_verification',
    description: 'EIN Verification (IRS Letter 147C or SS-4)',
    instructions: 'Upload your IRS EIN confirmation letter.',
    accepted_formats: ['pdf', 'jpg', 'png'],
    max_file_size: 10485760,
    is_required: true,
  },
  {
    id: 'employer_mou',
    document_type: 'employer_mou',
    description: 'Signed Memorandum of Understanding',
    instructions: `Upload the signed MOU between your program and ${PLATFORM_DEFAULTS.orgName}.`,
    accepted_formats: ['pdf'],
    max_file_size: 10485760,
    is_required: true,
  },
  {
    id: 'supervisor_designation',
    document_type: 'supervisor_designation',
    description: 'Journeyworker / Supervisor Designation',
    instructions: 'Upload documentation designating your qualified journeyworker supervisor.',
    accepted_formats: ['pdf', 'jpg', 'png'],
    max_file_size: 10485760,
  },
  {
    id: 'ipla_packet',
    document_type: 'ipla_packet',
    description: 'IPLA Licensing Packet',
    instructions: 'Upload your Indiana Professional Licensing Agency packet.',
    accepted_formats: ['pdf'],
    max_file_size: 10485760,
  },
];

export function programHolderDocumentStatus(row: {
  status?: string | null;
  approved?: boolean | null;
}): 'pending' | 'approved' | 'rejected' {
  if (row.status === 'approved' || row.status === 'rejected' || row.status === 'pending') {
    return row.status;
  }
  if (row.approved === true) return 'approved';
  if (row.approved === false) return 'rejected';
  return 'pending';
}

// Pure onboarding requirement lists + resolver. These live in this
// client-safe module (not onboarding-readiness, which is a server module
// that transitively imports node:crypto via achieve-cna-agreements) so
// client components can import them without breaking the browser bundle.
// onboarding-readiness re-exports them for its existing server callers.
export const HVAC_PROGRAM_HOLDER_REQUIRED_DOCUMENTS = [
  { type: 'government_id', label: 'Government-issued photo ID' },
  { type: 'business_registration', label: 'Business registration for the contracting entity' },
  { type: 'insurance', label: 'Current general liability insurance certificate' },
  { type: 'epa_608', label: 'EPA Section 608 technician certification' },
  { type: 'w9', label: 'Completed IRS Form W-9' },
  { type: 'hvac_training_plan', label: 'Approved HVAC syllabus and training plan' },
  { type: 'profile_photo', label: 'Program Holder profile picture' },
] as const;

export const PROGRAM_HOLDER_STUDENT_MEDIA_DOCUMENTS = [
  { type: 'student_photo', label: 'Student training photo' },
  { type: 'student_video', label: 'Student training video' },
] as const;

export const CORE_PROGRAM_HOLDER_REQUIRED_DOCUMENTS = [
  { type: 'government_id', label: 'Government-issued photo ID' },
  { type: 'business_registration', label: 'Business registration for the contracting entity' },
  { type: 'insurance', label: 'Current general liability insurance certificate' },
  { type: 'w9', label: 'Completed IRS Form W-9' },
  { type: 'training_plan', label: 'Approved program syllabus and training plan' },
] as const;

export function requiredProgramHolderDocuments(isHvac: boolean, features: Record<string, unknown> = {}) {
  const requirements = isHvac ? HVAC_PROGRAM_HOLDER_REQUIRED_DOCUMENTS : CORE_PROGRAM_HOLDER_REQUIRED_DOCUMENTS;
  return [...requirements, ...(features.student_media_required === true ? PROGRAM_HOLDER_STUDENT_MEDIA_DOCUMENTS : [])]
    .filter(item => !(item.type === 'insurance' && features.insurance_required === false));
}
