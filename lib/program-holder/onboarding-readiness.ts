import { ACHIEVE_HOLDER_ID, achieveCnaAgreements, hasCurrentAchieveSignature } from './achieve-cna-agreements';
import media from './onboarding-media.json';
import { isApprovedDocument } from './document-review';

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

export type ProgramHolderReadiness = {
  ready: boolean;
  missing: string[];
  mouSigned: boolean;
  handbookAcknowledged: boolean;
  rightsAcknowledged: boolean;
};

export async function getStudentPaymentReadiness(db: any, enrollmentId: string) {
  const { data: student } = await db
    .from('program_enrollments')
    .select(
      'full_name,status,enrollment_state,training_start_date,training_end_date,progress_percent,total_hours_completed,lms_completed,practical_skills_verified,certificate_issued_at',
    )
    .eq('id', enrollmentId)
    .maybeSingle();
  if (!student) return { ready: false, missing: ['Student enrollment record'] };
  const name = student.full_name || 'Student';
  const missing = [
    ...(!['completed', 'graduated'].includes(String(student.status))
      ? [`${name}: graduation closeout`]
      : []),
    ...(!student.training_start_date ? [`${name}: training start date`] : []),
    ...(!student.training_end_date ? [`${name}: training end date`] : []),
    ...(Number(student.progress_percent || 0) < 100 ? [`${name}: final progress`] : []),
    ...(Number(student.total_hours_completed || 0) < 48
      ? [`${name}: 48 completed WorkOne training hours`]
      : []),
    ...(!student.lms_completed ? [`${name}: coursework completion verification`] : []),
    ...(!student.practical_skills_verified ? [`${name}: practical skills verification`] : []),
    ...(!student.certificate_issued_at ? [`${name}: certificate receipt date`] : []),
  ];
  return { ready: missing.length === 0, missing };
}

export async function getProgramHolderPaymentReadiness(
  db: any,
  holderId: string,
): Promise<ProgramHolderReadiness> {
  const { data: holder, error: holderError } = await db
    .from('program_holders')
    .select('user_id,mou_signed,mou_status,mou_type,features')
    .eq('id', holderId)
    .maybeSingle();

  if (holderError) throw new Error('Program Holder payment readiness could not be verified.');
  if (!holder?.user_id) {
    return {
      ready: false,
      missing: ['Program Holder record'],
      mouSigned: false,
      handbookAcknowledged: false,
      rightsAcknowledged: false,
    };
  }

  const evidence = await Promise.all([
    db
      .from('program_holder_acknowledgements')
      .select('document_type')
      .eq('user_id', holder.user_id),
    db
      .from('program_holder_documents')
      .select('document_type,status,approved')
      .eq('user_id', holder.user_id),
    db
      .from('program_enrollments')
      .select(
        'full_name,training_start_date,training_end_date,total_hours_completed,lms_completed,practical_skills_verified,certificate_issued_at',
      )
      .eq('program_holder_id', holderId)
      .in('status', ['completed', 'graduated']),
    db
      .from('program_holder_programs')
      .select('programs(slug)')
      .eq('program_holder_id', holderId)
      .eq('status', 'active'),
    db
      .from('image_release_consents')
      .select('id')
      .eq('user_id', holder.user_id)
      .eq('granted', true)
      .is('revoked_at', null)
      .maybeSingle(),
    db
      .from('program_holder_payouts')
      .select('payout_provider,payouts_enabled,transfers_enabled,quickbooks_sync_status')
      .eq('user_id', holder.user_id)
      .maybeSingle(),
  ]);

  if (evidence.some(result => result.error)) throw new Error('Program Holder payment readiness evidence could not be verified.');
  const [{ data: acknowledgements }, { data: documents }, { data: graduated }, { data: assignments }, { data: imageRelease }, { data: payoutProfile }] = evidence;
  const approvedTypes = new Set(
    (documents || [])
      .filter(isApprovedDocument)
      .map((document: any) => String(document.document_type)),
  );
  const acknowledgedTypes = new Set(
    (acknowledgements || []).map((item: any) => String(item.document_type)),
  );
  const isAchieve = holderId === ACHIEVE_HOLDER_ID;
  const packet = isAchieve ? achieveCnaAgreements(holder.features) : null;
  const ndaSigned = isAchieve
    ? hasCurrentAchieveSignature(holder.features, 'nda', packet?.digest)
    : ['nda', 'non_disclosure', 'confidentiality'].some((type) =>
        acknowledgedTypes.has(type),
      );
  const mouSigned =
    holder.mou_signed === true &&
    (!isAchieve || hasCurrentAchieveSignature(holder.features, 'mou', packet?.digest)) &&
    // 'countersigned' = legacy admin countersign stamp; signed (see
    // onboarding-status.ts).
    ['signed', 'fully_executed', 'countersigned'].includes(String(holder.mou_status || 'signed'));
  const handbookAcknowledged = acknowledgedTypes.has('handbook_signature_v1') || acknowledgedTypes.has('handbook');
  const rightsAcknowledged = acknowledgedTypes.has('rights');
  const isHvac = (assignments || []).some((item: any) => item.programs?.slug === 'hvac-technician');
  const features = holder.features && typeof holder.features === 'object' ? holder.features : {};
  const requiresMediaRelease = features.require_image_release === true || features.student_media_required === true;
  const payoutProvider = String(features.payout_provider || payoutProfile?.payout_provider || '').toLowerCase();
  const required = requiredProgramHolderDocuments(isHvac, features);
  const incompleteBackWork = (graduated || []).flatMap((student: any) => {
    const name = student.full_name || 'Graduated student';
    const gaps = [] as string[];
    if (!student.training_start_date || !student.training_end_date) gaps.push('training dates');
    if (Number(student.total_hours_completed || 0) < 48) gaps.push('48-hour WorkOne record');
    if (!student.lms_completed) gaps.push('coursework verification');
    if (!student.practical_skills_verified) gaps.push('skills verification');
    if (!student.certificate_issued_at) gaps.push('credential date');
    return gaps.length ? [`${name}: ${gaps.join(', ')}`] : [];
  });
  const missing = [
    ...(!mouSigned ? ['Signed current Program Holder MOU'] : []),
    ...(!handbookAcknowledged ? ['Program Holder handbook signature'] : []),
    ...(!rightsAcknowledged ? ['Rights and responsibilities acknowledgement'] : []),
    ...(!ndaSigned ? [isAchieve ? 'Signed current Achieve CNA NDA' : 'Confidentiality acknowledgement'] : []),
    ...(!isAchieve && !acknowledgedTypes.has('non_compete') ? ['Non-compete and non-solicitation acknowledgement'] : []),
    ...(!acknowledgedTypes.has(media.version) ? ['PARIS onboarding video and signed understanding acknowledgement'] : []),
    ...required.filter((item) => !approvedTypes.has(item.type)).map((item) => item.label),
    ...(!approvedTypes.has('company_logo') ? ['Program Holder company logo'] : []),
    ...(requiresMediaRelease && !imageRelease ? ['Signed image release'] : []),
    ...(payoutProvider === 'quickbooks' && !['active', 'connected', 'synced', 'complete'].includes(
      String(payoutProfile?.quickbooks_sync_status || '').toLowerCase(),
    )
      ? ['QuickBooks payment-record connection']
      : []),
    ...(payoutProvider === 'paypal' && !(
      payoutProfile?.payout_provider === 'paypal' &&
      payoutProfile?.payouts_enabled === true &&
      payoutProfile?.transfers_enabled === true
    )
      ? ['PayPal payout connection']
      : []),
    ...incompleteBackWork,
  ];

  return {
    ready: missing.length === 0,
    missing,
    mouSigned,
    handbookAcknowledged,
    rightsAcknowledged,
  };
}
