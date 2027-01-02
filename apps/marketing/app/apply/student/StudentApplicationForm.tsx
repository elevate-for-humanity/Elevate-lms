'use client';

import { PUBLIC_CONTACT_PHONE } from '@/lib/config/public-contact-phone';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { EMT_INQUIRY_HREF, isEmtInquiryOnly } from '@/lib/programs/emt-inquiry-only';
import { useApplicationDraft } from '@/hooks/useApplicationDraft';
import {
  TRANSFER_HOURS_EVIDENCE_ACCEPT,
  uploadTransferHoursEvidence,
} from '@/lib/applications/upload-transfer-hours-evidence';
import {
  IDENTITY_DOCUMENT_ACCEPT,
  uploadIdentityDocument,
} from '@/lib/applications/upload-identity-document';
import ApprenticeshipFundingNotice from '@/components/apply/ApprenticeshipFundingNotice';
import AutopayRequirementNotice from '@/components/apply/AutopayRequirementNotice';
import { WORKONE_INDY_BOOKING_URL } from '@/lib/workone/booking';
import { resolveProgram } from '@/lib/program-registry';
import { safeStudentApplicationNextStep, isExternalStudentApplicationNextStep } from '@/lib/enrollment/paid-admission-response';
import {
  fundingOptionsForProgram,
  fundingSourceLabel,
  workforceFundingOfferedFor,
} from '@/lib/programs/funding-options';

import { getEnchantedHeartsProgram } from '@/lib/partners/enchanted-hearts';

const FUNDING_SOURCE_OPTIONS = [
  { value: 'agency_funding', label: 'Healthcare partner sponsorship review' },
  { value: 'self_pay', label: 'Self-pay / Payment plan' },
  { value: 'wioa', label: 'WIOA / WorkOne funding' },
  { value: 'wrg', label: 'Workforce Ready Grant' },
  { value: 'jri', label: 'Job Ready Indy / Reentry funding' },
  { value: 'employer_sponsored', label: 'Employer sponsored' },
  { value: 'not_sure', label: 'Not sure yet' },
] as const;

const WORKONE_INTAKE_URL = WORKONE_INDY_BOOKING_URL;

interface StudentApplicationFormProps {
  initialProgram?: string;
  lockedProgram?: boolean;
  initialHostShopName?: string;
  applicationIntent?: 'inquiry' | 'enrollment';
  paymentSessionId?: string;
  initialFundingSource?: string;
  /** Canonical program list from the server (published DB programs). */
  programOptions?: { value: string; label: string; price?: number }[];
}

type SubmissionResult = {
  success: boolean;
  message?: string;
  error?: string;
  warning?: string;
  activated?: boolean;
};

type ApiResult = Record<string, any>;

type StudentForm = {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  email: string;
  phone: string;
  preferredContact: string;
  address: string;
  city: string;
  state: string;
  zipCode: string;
  countyOfResidence: string;
  program: string;
  modalityPreference: string;
  hasHostShop: string;
  hostShopName: string;
  transferHours: string;
  fundingSource: string;
  fundingEligibilityStatus: string;
  hasWorkOneReferral: string;
  workoneCenter: string;
  householdIncome: string;
  familySize: string;
  employmentStatus: string;
  currentEmployer: string;
  highestEducation: string;
  militaryConnected: string;
  felonRecord: string;
  felonDetails: string;
  hasCaseManager: string;
  caseManagerAgency: string;
  transportationNeeds: string;
  childcareNeeds: string;
  supportNeeds: string;
  goals: string;
  howDidYouHear: string;
  // Identity packet (owner rule, Dec 7 2026): collected on the application so
  // no later step re-asks. The SSN is never written to the saved draft.
  ssn: string;
  taxIdType: 'ssn' | 'itin' | 'later';
  idType: string;
  idState: string;
  idExpiration: string;
};

type DraftData = {
  form: StudentForm;
  workOneAcknowledged: boolean;
  apprenticeshipFundingConfirmed?: boolean;
};

// Fallback only — the form page passes the canonical published-program list
// (lib/programs/application-program-options) as programOptions. This static
// list exists so the form still renders if that load fails; labels match the
// catalog's canonical titles.
const FALLBACK_PROGRAMS = [
  { value: 'cna', label: 'Certified Nursing Assistant (CNA)' },
  { value: 'medical-assistant', label: 'Medical Assistant' },
  { value: 'hvac-technician', label: 'HVAC Technician' },
  { value: 'cdl-training', label: 'CDL Training (Class A/B)' },
  { value: 'barber-apprenticeship', label: 'Barber Apprenticeship' },
  { value: 'cosmetology-apprenticeship', label: 'Cosmetology / Hairstylist' },
  { value: 'esthetician-apprenticeship', label: 'Esthetician Apprenticeship' },
  { value: 'nail-technician-apprenticeship', label: 'Nail Technician Apprenticeship' },
  { value: 'phlebotomy', label: 'Phlebotomy Technician' },
  { value: 'qma', label: 'Qualified Medication Aide (QMA)' },
  { value: 'it-help-desk', label: 'IT Help Desk' },
  { value: 'welding', label: 'Welding' },
  { value: 'bookkeeping', label: 'Bookkeeping / Financial Literacy' },
  { value: 'other', label: 'Other / Not sure yet' },
];

const STEP_LABELS = ['Contact', 'Program', 'Funding', 'Background', 'Identity', 'Review'];

function createSubmissionKey(): string {
  try {
    return globalThis.crypto.randomUUID();
  } catch {
    return `student-apply-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

async function postApplication(payload: Record<string, unknown>, idempotencyKey: string) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 65000);

  try {
    const res = await fetch('/api/applications', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Idempotency-Key': idempotencyKey,
      },
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as ApiResult;
    return { res, data };
  } finally {
    window.clearTimeout(timeout);
  }
}

function createEmptyForm(initialProgram: string, initialFundingSource = ''): StudentForm {
  return {
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    email: '',
    phone: '',
    preferredContact: 'phone',
    address: '',
    city: '',
    state: 'Indiana',
    zipCode: '',
    countyOfResidence: '',
    program: initialProgram,
    modalityPreference: '',
    hasHostShop: '',
    hostShopName: '',
    transferHours: '',
    fundingSource: fundingOptionsForProgram(initialProgram, FUNDING_SOURCE_OPTIONS).find((option) => option.value === initialFundingSource)?.value || '',
    fundingEligibilityStatus: '',
    hasWorkOneReferral: '',
    workoneCenter: '',
    householdIncome: '',
    familySize: '',
    employmentStatus: '',
    currentEmployer: '',
    highestEducation: '',
    militaryConnected: '',
    felonRecord: '',
    felonDetails: '',
    hasCaseManager: '',
    caseManagerAgency: '',
    transportationNeeds: '',
    childcareNeeds: '',
    supportNeeds: '',
    goals: '',
    howDidYouHear: '',
    ssn: '',
    taxIdType: 'ssn',
    idType: 'drivers_license',
    idState: '',
    idExpiration: '',
  };
}

export default function StudentApplicationForm({
  initialProgram = '',
  applicationIntent = 'inquiry',
  paymentSessionId = '',
  lockedProgram = false,
  initialHostShopName = '',
  initialFundingSource = '',
  programOptions,
}: StudentApplicationFormProps) {
  const basePrograms = programOptions?.length
    ? [...programOptions, { value: 'other', label: 'Other / Not sure yet' }]
    : FALLBACK_PROGRAMS;
  // A locked program (e.g. a host-shop link) must always render even if it is
  // not in the published application list.
  const PROGRAMS =
    lockedProgram && initialProgram && !basePrograms.some((p) => p.value === initialProgram)
      ? [
          ...basePrograms.filter((p) => p.value !== 'other'),
          { value: initialProgram, label: resolveProgram(initialProgram)?.name ?? initialProgram },
          ...basePrograms.filter((p) => p.value === 'other'),
        ]
      : basePrograms;
  const router = useRouter();
  const [form, setForm] = useState<StudentForm>(() => ({
    ...createEmptyForm(initialProgram, initialFundingSource),
    ...(initialHostShopName ? { hasHostShop: 'yes', hostShopName: initialHostShopName } : {}),
  }));
  const [submissionKey] = useState(createSubmissionKey);
  const [step, setStep] = useState(1);
  const [showResume, setShowResume] = useState(false);
  const [workOneAcknowledged, setWorkOneAcknowledged] = useState(false);
  const [apprenticeshipFundingConfirmed, setApprenticeshipFundingConfirmed] = useState(false);
  const [consentAcknowledged, setConsentAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [transferHoursDocument, setTransferHoursDocument] = useState<File | null>(null);
  const [identityFront, setIdentityFront] = useState<File | null>(null);
  const [identityBack, setIdentityBack] = useState<File | null>(null);
  const [identitySelfie, setIdentitySelfie] = useState<File | null>(null);

  const { hasDraft, savedData, savedStep, savedAt, saveDraft, clearDraft } =
    useApplicationDraft<DraftData>('student-apply');
  const draftPromptHandled = useRef(false);

  useEffect(() => {
    if (hasDraft && !draftPromptHandled.current) {
      draftPromptHandled.current = true;
      setShowResume(true);
    }
  }, [hasDraft]);

  const requiresWorkOne = form.fundingSource === 'wioa' || form.fundingSource === 'wrg';
  const isApprenticeship = form.program.includes('apprenticeship');
  // Canonical tuition of the selected program, when this surface carries it
  // (published DB program rows include price). The self-pay autopay
  // disclosure quotes the program's own deposit/installment terms from it;
  // when it is absent the notice falls back to the owner's standard wording.
  const selectedProgramPrice = programOptions?.find((option) => option.value === form.program)?.price;
  const selectedTuitionCents = selectedProgramPrice ? Math.round(selectedProgramPrice * 100) : undefined;
  // Owner rule (2026-11-28): workforce-funded applicants — apprentices
  // included — are never deposit-gated. Funded applications submit for
  // Admissions review; only self-pay enrollment requires verified payment.
  const stateFunded =
    requiresWorkOne ||
    form.fundingSource === 'agency_funding' ||
    form.fundingSource === 'jri' ||
    form.fundingSource === 'employer_sponsored' ||
    form.fundingSource === 'employer';
  const paymentRequired = applicationIntent === 'enrollment' && !stateFunded && !paymentSessionId;
  const apprenticeshipFundingSelected =
    isApprenticeship && Boolean(form.fundingSource) && form.fundingSource !== 'self_pay';
  const transferHoursClaimed = Math.max(0, Number.parseInt(form.transferHours || '0', 10) || 0);

  function handleChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
  ) {
    const { name, value } = e.target;
    if (lockedProgram && name === 'program') return;
    setResult(null);
    if (name === 'program' && value.includes('apprenticeship')) {
      // Keep the applicant's declared funding path when they switch to an
      // apprenticeship program — never force it back to self-pay. Exception
      // (owner rule, Dec 4 2026): a workforce-funding selection may not carry
      // into a program it is not offered for (beauty programs are self-pay
      // only), so clear a selection the new program does not offer.
      setForm((prev) => ({
        ...prev,
        program: value,
        fundingSource: fundingOptionsForProgram(value, FUNDING_SOURCE_OPTIONS).some(
          (option) => option.value === prev.fundingSource,
        )
          ? prev.fundingSource
          : '',
      }));
      setApprenticeshipFundingConfirmed(false);
      return;
    }
    if (name === 'program') {
      setForm((prev) => ({
        ...prev,
        program: value,
        fundingSource: fundingOptionsForProgram(value, FUNDING_SOURCE_OPTIONS).some(
          (option) => option.value === prev.fundingSource,
        )
          ? prev.fundingSource
          : '',
      }));
      if (!value.includes('apprenticeship')) setTransferHoursDocument(null);
      return;
    }
    setForm((prev) => ({ ...prev, [name]: value }));
    if (name === 'fundingSource' && value !== 'wioa' && value !== 'wrg') {
      setWorkOneAcknowledged(false);
    }
    if (name === 'fundingSource') setApprenticeshipFundingConfirmed(false);
    if (name === 'program' && !value.includes('apprenticeship')) {
      setTransferHoursDocument(null);
    }
    if (name === 'transferHours' && (Number.parseInt(value || '0', 10) || 0) <= 0) {
      setTransferHoursDocument(null);
    }
  }

  function persist(nextStep = step) {
    draftPromptHandled.current = true;
    // The SSN is never persisted to the on-device draft.
    saveDraft({ form: { ...form, ssn: '' }, workOneAcknowledged, apprenticeshipFundingConfirmed }, nextStep);
  }

  function resumeDraft() {
    if (!savedData) return;
    const resumed = lockedProgram
      ? { ...savedData.form, program: initialProgram, ...(initialHostShopName ? { hasHostShop: 'yes', hostShopName: initialHostShopName } : {}) }
      : savedData.form;
    if (isEmtInquiryOnly(resumed.program)) {
      router.push(EMT_INQUIRY_HREF);
      return;
    }
    setForm({ ...resumed, ssn: '' });
    setWorkOneAcknowledged(savedData.workOneAcknowledged);
    setApprenticeshipFundingConfirmed(Boolean(savedData.apprenticeshipFundingConfirmed));
    setTransferHoursDocument(null);
    setStep(Math.min(Math.max(savedStep || 1, 1), 6));
    setShowResume(false);
  }

  function validateStep(current: number): string | null {
    if (current === 1) {
      if (!form.firstName || !form.lastName || !form.dateOfBirth || !form.email || !form.phone) {
        return 'Complete your name, date of birth, email, and phone number.';
      }
      // Format checks — presence-only validation previously let "notanemail",
      // "abc" as a phone, "12" as a ZIP, and a 2030 birth date advance.
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
        return 'Enter a valid email address (for example, name@example.com).';
      }
      if (form.phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length !== 10) {
        return 'Enter a valid 10-digit phone number.';
      }
      const dob = new Date(`${form.dateOfBirth}T12:00:00`);
      if (Number.isNaN(dob.getTime()) || dob.getTime() > Date.now()) {
        return 'Enter a valid date of birth — it cannot be in the future.';
      }
      if (!form.address || !form.city || !form.state || !form.zipCode) {
        return 'Complete your current address, city, state, and ZIP code.';
      }
      if (!/^\d{5}(-\d{4})?$/.test(form.zipCode.trim())) {
        return 'Enter a valid 5-digit ZIP code.';
      }
    }
    if (current === 2) {
      if (!form.program) return 'Select a program of interest.';
      if (isApprenticeship && form.hasHostShop === 'yes' && !form.hostShopName) {
        return 'Enter the name of your current or proposed Host Shop.';
      }
      if (isApprenticeship && transferHoursClaimed > 0 && !transferHoursDocument) {
        return 'Upload documentation showing the apprenticeship hours you want transferred.';
      }
    }
    if (current === 3) {
      if (!form.fundingSource) return 'Select a funding/payment option or choose Not sure yet.';
      if (!fundingOptionsForProgram(form.program, FUNDING_SOURCE_OPTIONS).some((option) => option.value === form.fundingSource)) {
        return 'Choose an available funding option for this program.';
      }
      if (requiresWorkOne && !workOneAcknowledged) {
        return 'For WIOA or Workforce Ready Grant, confirm that you scheduled or started the WorkOne intake process.';
      }
    }
    if (current === 5) {
      // Identity packet: collected once, here, so verify-identity never has
      // to re-ask. Mirrors the verification rules (passport needs no back).
      const ssnDigits = form.ssn.replace(/\D/g, '');
      // Tax-ID deferral (owner rule, Dec 23 2026): choosing "provide it
      // later" skips the number entirely — Admissions collects it
      // securely afterwards (never by email) and the server records a
      // staff follow-up on the application. The ID uploads below stay
      // required (owner rule, Dec 7 2026); only the number defers.
      if (form.taxIdType !== 'later' && ssnDigits.length !== 9) {
        return 'Enter your complete 9-digit Social Security number or ITIN. / Ingrese su número completo de 9 dígitos de Seguro Social o ITIN.';
      }
      if (!form.idType) return 'Select the type of government-issued ID you are providing.';
      if (form.idType !== 'passport' && !form.idState.trim()) {
        return 'Enter the state that issued your ID.';
      }
      if (!form.idExpiration) return 'Enter your ID expiration date.';
      if (!identityFront || !identitySelfie || (form.idType !== 'passport' && !identityBack)) {
        return 'Upload the front of your ID, the back unless you are using a passport, and a current selfie.';
      }
    }
    return null;
  }

  function nextStep() {
    const error = validateStep(step);
    if (error) {
      setResult({ success: false, error });
      return;
    }
    const next = Math.min(step + 1, 6);
    persist(next);
    setStep(next);
    setResult(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function previousStep() {
    const previous = Math.max(step - 1, 1);
    persist(previous);
    setStep(previous);
    setResult(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isEmtInquiryOnly(form.program)) {
      router.push(EMT_INQUIRY_HREF);
      return;
    }
    setResult(null);

    if (paymentRequired) {
      setResult({
        success: false,
        error: 'Complete the verified payment or BNPL checkout before submitting this enrollment application.',
      });
      return;
    }

    const priorErrors = [1, 2, 3, 5].map(validateStep).find(Boolean);
    if (priorErrors) {
      setResult({ success: false, error: priorErrors });
      return;
    }
    if (!consentAcknowledged) {
      setResult({
        success: false,
        error: 'Confirm the application certification and information-verification consent before submitting.',
      });
      return;
    }

    setSubmitting(true);

    const supportSummary = [
      form.employmentStatus ? `Employment status: ${form.employmentStatus}` : '',
      form.currentEmployer ? `Current employer: ${form.currentEmployer}` : '',
      form.highestEducation ? `Highest education: ${form.highestEducation}` : '',
      form.militaryConnected ? `Military connected: ${form.militaryConnected}` : '',
      form.felonRecord ? `Criminal record response: ${form.felonRecord}` : '',
      form.felonDetails ? `Record details: ${form.felonDetails}` : '',
      form.transportationNeeds ? `Transportation needs: ${form.transportationNeeds}` : '',
      form.childcareNeeds ? `Childcare needs: ${form.childcareNeeds}` : '',
      form.goals ? `Career goals: ${form.goals}` : '',
      form.supportNeeds ? `Other support needs: ${form.supportNeeds}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    const payload = {
      firstName: form.firstName,
      lastName: form.lastName,
      dateOfBirth: form.dateOfBirth,
      email: form.email,
      phone: form.phone,
      preferredContact: form.preferredContact,
      address: form.address,
      city: form.city,
      state: form.state,
      zip: form.zipCode,
      zipCode: form.zipCode,
      countyOfResidence: form.countyOfResidence || undefined,
      program: form.program,
      programSlug: form.program,
      modalityPreference: form.modalityPreference || undefined,
      hasHostShop: isApprenticeship ? form.hasHostShop || undefined : undefined,
      hostShopName: isApprenticeship ? form.hostShopName || undefined : undefined,
      transferHours: isApprenticeship ? form.transferHours || '0' : '0',
      fundingType: form.fundingSource,
      funding: form.fundingSource,
      fundingEligibilityStatus: form.fundingEligibilityStatus || undefined,
      householdIncome: form.householdIncome || undefined,
      familySize: form.familySize || undefined,
      hasCaseManager: form.hasCaseManager || undefined,
      caseManagerAgency: form.caseManagerAgency || undefined,
      supportNeeds: supportSummary || undefined,
      howDidYouHear: form.howDidYouHear || undefined,
      workoneIntakeCompleted: requiresWorkOne ? 'scheduled_or_in_process' : undefined,
      workOneAppointmentConfirmed: requiresWorkOne ? workOneAcknowledged : false,
      workoneCenter: requiresWorkOne ? form.workoneCenter || undefined : undefined,
      workoneChecklist: requiresWorkOne
        ? ['WorkOne intake appointment scheduled or intake process started']
        : undefined,
      workOneAppointmentUrl: requiresWorkOne ? WORKONE_INTAKE_URL : undefined,
      source: applicationIntent === 'enrollment' ? 'student-application' : 'intake-form',
      applicationCertification: true,
      applicationIntent: stateFunded ? 'enrollment' : applicationIntent,
      // Identity packet: the SSN travels only in this submission and is
      // hashed into the secure identity record server-side; the document ids
      // reference the staged uploads below.
      ssn: form.taxIdType === 'later' ? '' : form.ssn.replace(/\D/g, ''),
      taxIdType: form.taxIdType,
      idType: form.idType,
      idState: form.idType === 'passport' ? undefined : form.idState.trim().toUpperCase(),
      idExpiration: form.idExpiration,
      identityDocumentIds: [] as string[],
      billingInvoiceId: stateFunded ? undefined : paymentSessionId || undefined,
      apprenticeshipFundingApprovalAcknowledged: apprenticeshipFundingSelected
        ? apprenticeshipFundingConfirmed
        : undefined,
    };

    try {
      if (isApprenticeship && transferHoursClaimed > 0) {
        if (!transferHoursDocument) {
          setResult({
            success: false,
            error: 'Upload documentation showing the apprenticeship hours you want transferred.',
          });
          return;
        }
        await uploadTransferHoursEvidence({
          file: transferHoursDocument,
          email: form.email,
          program: form.program,
          hoursClaimed: transferHoursClaimed,
        });
      }

      // Stage the identity uploads (unverified) and carry their document ids
      // with the submission so the server links them to the new account.
      const identityUploads: Array<{ part: 'front' | 'back' | 'selfie'; file: File | null }> = [
        { part: 'front', file: identityFront },
        { part: 'back', file: identityBack },
        { part: 'selfie', file: identitySelfie },
      ];
      for (const upload of identityUploads) {
        if (!upload.file) continue;
        if (upload.part === 'back' && form.idType === 'passport') continue;
        const uploaded = await uploadIdentityDocument({
          file: upload.file,
          email: form.email,
          program: form.program,
          identityPart: upload.part,
          idType: form.idType,
          idState: form.idType === 'passport' ? undefined : form.idState.trim().toUpperCase(),
          idExpiration: form.idExpiration,
        });
        payload.identityDocumentIds.push(uploaded.documentId);
      }

      const { res, data } = await postApplication(payload, submissionKey);
      if (res.status === 409 && data.inquiryUrl === EMT_INQUIRY_HREF) {
        router.push(EMT_INQUIRY_HREF);
        return;
      }
      if (res.ok && (data.ok === true || data.success === true) && (data.id || data.applicationId || data.referenceNumber)) {
        clearDraft();
        const duplicateWarning = data.duplicateWarning || undefined;
        setResult({
          success: true,
          activated: data.applicationStatus === 'enrolled',
          message: stateFunded
            ? 'Application received. Admissions must review and approve your enrollment.'
            : data.applicationStatus === 'enrolled'
              ? 'Enrollment activated. Opening your dashboard.'
              : data.recordType === 'lead'
                ? 'Intake received. Follow the next step to continue your application.'
                : 'Application received. Check your status for the next step.',
          ...(duplicateWarning ? { warning: duplicateWarning } : {}),
        });
        const ref = data.referenceNumber || '';
        const prog = data.program || form.program || '';
        const q = new URLSearchParams();
        if (ref) q.set('ref', ref);
        if (prog) q.set('program', prog);
        const suffix = q.toString() ? `?${q.toString()}` : '';
        const nextStepUrl = safeStudentApplicationNextStep(data.nextStepUrl, `/apply/success${suffix}`);
        setTimeout(() => {
          if (isExternalStudentApplicationNextStep(nextStepUrl)) window.location.assign(nextStepUrl);
          else router.push(nextStepUrl);
        }, 1200);
      } else {
        setResult({
          success: false,
          error: data.error || 'The application could not be submitted. Please review the form and try again.',
        });
      }
    } catch (error) {
      persist(step);
      setResult({
        success: false,
        error:
          error instanceof Error
            ? error.message
            : `The application service could not be reached. Your progress is saved on this device. Please try again. If the issue continues, call ${PUBLIC_CONTACT_PHONE.display}.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  const fieldClass =
    'w-full rounded-lg border border-slate-400 bg-white px-4 py-3 text-base text-slate-950 focus:border-brand-red-600 focus:outline-none focus:ring-2 focus:ring-red-100';
  const labelClass = 'mb-1 block text-sm font-bold text-slate-950';

  if (result?.success) {
    return (
      <div className="rounded-xl border border-green-300 bg-white p-8 text-center sm:p-12">
        <h3 className="text-2xl font-black text-slate-950">{result.activated ? 'Enrollment Activated' : stateFunded ? 'Application Received for Review' : 'Application Received'}</h3>
        <p className="mt-3 text-base text-slate-800">{result.message}</p>
        {result.warning && (
          <div className="mx-auto mt-4 max-w-md rounded-lg border border-amber-300 bg-amber-50 p-3 text-left text-sm text-amber-950">
            <strong>Note:</strong> {result.warning}
          </div>
        )}
        <p className="mt-4 text-sm font-semibold text-slate-800">Opening your confirmation page…</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-slate-300 bg-white p-6 sm:p-8">
      <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-4"><h3 className="font-black text-slate-950">{applicationIntent === 'enrollment' ? 'Full Enrollment Application' : 'Intake Application — request information'}</h3><p className="mt-2 text-sm leading-6 text-slate-700">{applicationIntent === 'enrollment' ? 'Submit your full application to activate your enrollment and dashboard. Funded applicants submit for review with no payment; self-pay students complete verified payment to activate. Complete orientation, required documents, and any required training placement before training starts.' : 'Ask questions and let admissions help you compare programs. No payment is required for this inquiry. It does not enroll you or reserve a Host Shop placement.'}</p></div>
      {showResume && savedData && (
        <div className="mb-6 rounded-xl border border-blue-300 bg-blue-50 p-4 text-slate-950">
          <p className="font-black">You have a saved application</p>
          <p className="mt-1 text-sm">
            Saved {savedAt ? savedAt.toLocaleString() : 'recently'}. Resume where you left off or start fresh.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={resumeDraft} className="rounded-lg bg-brand-blue-700 px-4 py-2 text-sm font-bold text-white">
              Resume application
            </button>
            <button
              type="button"
              onClick={() => {
                clearDraft();
                setTransferHoursDocument(null);
                setShowResume(false);
              }}
              className="rounded-lg border border-slate-400 bg-white px-4 py-2 text-sm font-bold text-slate-950"
            >
              Start fresh
            </button>
          </div>
        </div>
      )}

      <div className="mb-8">
        <div className="mb-3 flex items-center justify-between text-sm font-bold text-slate-700">
          <span>Step {step} of 6</span>
          <button type="button" onClick={() => persist(step)} className="text-brand-blue-700 underline">
            Save progress
          </button>
        </div>
        <div className="grid grid-cols-6 gap-1">
          {STEP_LABELS.map((label, index) => {
            const number = index + 1;
            return (
              <div key={label} className="text-center">
                <div className={`h-2 rounded-full ${number <= step ? 'bg-brand-red-600' : 'bg-slate-200'}`} />
                <span className={`mt-2 hidden text-xs sm:block ${number === step ? 'font-black text-slate-950' : 'text-slate-500'}`}>
                  {label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {step === 1 && (
        <section className="space-y-5">
          <div>
            <h3 className="text-xl font-black text-slate-950">Personal and contact information</h3>
            <p className="mt-1 text-sm text-slate-700">Use your legal name and current contact information.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="firstName" className={labelClass}>First Name *</label><input id="firstName" aria-label="First Name" name="firstName" required value={form.firstName} onChange={handleChange} className={fieldClass} autoComplete="given-name" /></div>
            <div><label htmlFor="lastName" className={labelClass}>Last Name *</label><input id="lastName" aria-label="Last Name" name="lastName" required value={form.lastName} onChange={handleChange} className={fieldClass} autoComplete="family-name" /></div>
            <div><label htmlFor="dateOfBirth" className={labelClass}>Date of Birth *</label><input id="dateOfBirth" aria-label="Date of Birth" type="date" name="dateOfBirth" required value={form.dateOfBirth} onChange={handleChange} className={fieldClass} /></div>
            <div><label htmlFor="preferredContact" className={labelClass}>Preferred Contact</label><select id="preferredContact" name="preferredContact" value={form.preferredContact} onChange={handleChange} className={fieldClass}><option value="phone">Phone</option><option value="text">Text</option><option value="email">Email</option></select></div>
            <div><label htmlFor="email" className={labelClass}>Email *</label><input id="email" aria-label="Email" type="email" name="email" required value={form.email} onChange={handleChange} className={fieldClass} autoComplete="email" /></div>
            <div><label htmlFor="phone" className={labelClass}>Phone *</label><input id="phone" aria-label="Phone" type="tel" name="phone" required value={form.phone} onChange={handleChange} className={fieldClass} autoComplete="tel" /></div>
            <div className="sm:col-span-2"><label htmlFor="address" className={labelClass}>Street Address *</label><input id="address" aria-label="Street Address" name="address" required value={form.address} onChange={handleChange} className={fieldClass} autoComplete="street-address" /></div>
            <div><label htmlFor="city" className={labelClass}>City *</label><input id="city" aria-label="City" name="city" required value={form.city} onChange={handleChange} className={fieldClass} /></div>
            <div><label htmlFor="state" className={labelClass}>State *</label><input id="state" aria-label="State" name="state" required value={form.state} onChange={handleChange} className={fieldClass} /></div>
            <div><label htmlFor="zipCode" className={labelClass}>ZIP Code *</label><input id="zipCode" aria-label="ZIP Code" name="zipCode" required value={form.zipCode} onChange={handleChange} className={fieldClass} inputMode="numeric" maxLength={10} /></div>
            <div><label htmlFor="countyOfResidence" className={labelClass}>County of Residence</label><input id="countyOfResidence" aria-label="County of Residence" name="countyOfResidence" value={form.countyOfResidence} onChange={handleChange} className={fieldClass} /></div>
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="space-y-5">
          <div>
            <h3 className="text-xl font-black text-slate-950">Program and training preferences</h3>
            <p className="mt-1 text-sm text-slate-700">Tell us what you want to study and how you prefer to train.</p>
          </div>
          <div><label htmlFor="program" className={labelClass}>Program of Interest *</label><select id="program" name="program" required disabled={lockedProgram} value={form.program} onChange={handleChange} className={fieldClass}>{!lockedProgram && <option value="">Select a program</option>}{lockedProgram && !PROGRAMS.some((program) => program.value === initialProgram) && <option value={initialProgram}>{getEnchantedHeartsProgram(initialProgram)?.title || initialProgram}</option>}{PROGRAMS.filter(program => !lockedProgram || program.value === initialProgram).map((program) => <option key={program.value} value={program.value}>{program.label}</option>)}</select></div>
          <div><label htmlFor="modalityPreference" className={labelClass}>Training Preference</label><select id="modalityPreference" name="modalityPreference" value={form.modalityPreference} onChange={handleChange} className={fieldClass}><option value="">No preference</option><option value="in_person">In person</option><option value="hybrid">Hybrid</option><option value="online">Online where available</option></select></div>
          {isApprenticeship && (
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-5">
              <h4 className="font-black text-slate-950">Apprenticeship placement information</h4>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div><label htmlFor="hasHostShop" className={labelClass}>Do you already have a Host Shop?</label><select id="hasHostShop" name="hasHostShop" value={form.hasHostShop} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option><option value="need_help">I need placement help</option></select></div>
                <div><label htmlFor="hostShopName" className={labelClass}>Host Shop Name</label><input id="hostShopName" name="hostShopName" value={form.hostShopName} onChange={handleChange} className={fieldClass} /></div>
                <div><label htmlFor="transferHours" className={labelClass}>Prior/Transfer Hours Claimed</label><input id="transferHours" type="number" min="0" name="transferHours" value={form.transferHours} onChange={handleChange} className={fieldClass} /><p className="mt-1 text-xs text-slate-600">Claimed hours require documentation and verification before credit is awarded.</p></div>
                {transferHoursClaimed > 0 && (
                  <div className="sm:col-span-2 rounded-lg border border-amber-300 bg-amber-50 p-4">
                    <label className={labelClass}>Transfer Hours Documentation *</label>
                    <input
                      type="file"
                      required
                      accept={TRANSFER_HOURS_EVIDENCE_ACCEPT}
                      onChange={(event) => {
                        setTransferHoursDocument(event.target.files?.[0] ?? null);
                        setResult(null);
                      }}
                      className="block w-full rounded-lg border border-amber-300 bg-white px-3 py-3 text-sm text-slate-950 file:mr-4 file:rounded-md file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:font-bold file:text-white"
                    />
                    <p className="mt-2 text-xs font-semibold text-amber-950">Upload an official transcript, hours statement, state-board record, prior school record, or employer/apprenticeship hours verification. PDF, JPG, PNG, or WEBP; maximum 10 MB.</p>
                    {transferHoursDocument && <p className="mt-2 text-xs text-slate-700">Selected: {transferHoursDocument.name}</p>}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {step === 3 && (
        <section className="space-y-5">
          <div><h3 className="text-xl font-black text-slate-950">Funding and eligibility</h3><p className="mt-1 text-sm text-slate-700">{isApprenticeship ? (workforceFundingOfferedFor(form.program) ? "Apprenticeship tuition is normally self-pay. If you have workforce or employer funding, choose it below — funded applications go to Admissions for review and no deposit is required." : "This apprenticeship program is self-pay only — WIOA, WorkOne, and Workforce Ready Grant funding do not cover it. Choose your payment option below.") : "Funding eligibility is determined by the applicable workforce agency, not by submitting this form."}</p></div>
          {isApprenticeship ? <ApprenticeshipFundingNotice /> : null}
          <div><label htmlFor="fundingSource" className={labelClass}>How do you plan to pay? *</label><select id="fundingSource" name="fundingSource" required value={form.fundingSource} onChange={handleChange} className={fieldClass}><option value="">Select an option</option>{fundingOptionsForProgram(form.program, FUNDING_SOURCE_OPTIONS).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></div>

          {/* Owner requirement (Jan 2, 2027): self-pay applicants are told,
              before any deposit is paid, that automatic payments and the
              signed recurring-payment paperwork are required after the
              deposit. Agency/program-funded applicants never see it. */}
          {form.fundingSource === 'self_pay' ? (
            <AutopayRequirementNotice
              programSlug={form.program || undefined}
              tuitionCents={selectedTuitionCents}
            />
          ) : null}

          {requiresWorkOne && (
            <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-5 text-amber-950">
              <h4 className="font-black">WorkOne intake required for this funding path</h4>
              <p className="mt-2 text-sm leading-6">Schedule or begin your WorkOne intake before submitting a WIOA/WRG-funded application.</p>
              <a href={WORKONE_INTAKE_URL} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-extrabold text-white">Schedule WorkOne Intake</a>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div><label htmlFor="fundingEligibilityStatus" className={labelClass}>WorkOne Status</label><select id="fundingEligibilityStatus" name="fundingEligibilityStatus" value={form.fundingEligibilityStatus} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="needs_appointment">Need appointment</option><option value="appointment_scheduled">Appointment scheduled</option><option value="in_process">Eligibility in process</option><option value="approved">Approved / referred</option></select></div>
                <div><label htmlFor="workoneCenter" className={labelClass}>WorkOne Center / Region</label><input id="workoneCenter" name="workoneCenter" value={form.workoneCenter} onChange={handleChange} className={fieldClass} /></div>
              </div>
              <label className="mt-4 flex items-start gap-3 text-sm font-bold"><input type="checkbox" checked={workOneAcknowledged} onChange={(event) => setWorkOneAcknowledged(event.target.checked)} className="mt-1 h-5 w-5" /><span>I have scheduled the WorkOne intake appointment or I am already working with WorkOne on this funding request.</span></label>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="hasWorkOneReferral" className={labelClass}>Referred by WorkOne?</label><select id="hasWorkOneReferral" name="hasWorkOneReferral" value={form.hasWorkOneReferral} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></div>
            <div><label htmlFor="familySize" className={labelClass}>Household Size</label><input id="familySize" type="number" min="1" name="familySize" value={form.familySize} onChange={handleChange} className={fieldClass} /></div>
            <div><label htmlFor="householdIncome" className={labelClass}>Approximate Annual Household Income</label><input id="householdIncome" type="number" min="0" name="householdIncome" value={form.householdIncome} onChange={handleChange} className={fieldClass} /><p className="mt-1 text-xs text-slate-600">Used only for preliminary funding/support screening. Workforce agencies make final eligibility decisions.</p></div>
          </div>
        </section>
      )}

      {step === 4 && (
        <section className="space-y-5">
          <div><h3 className="text-xl font-black text-slate-950">Background and support needs</h3><p className="mt-1 text-sm text-slate-700">These answers help admissions and workforce staff identify the correct pathway and support services.</p></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="employmentStatus" className={labelClass}>Employment Status</label><select id="employmentStatus" name="employmentStatus" value={form.employmentStatus} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="unemployed">Unemployed</option><option value="part_time">Employed part-time</option><option value="full_time">Employed full-time</option><option value="self_employed">Self-employed</option></select></div>
            <div><label htmlFor="currentEmployer" className={labelClass}>Current Employer</label><input id="currentEmployer" name="currentEmployer" value={form.currentEmployer} onChange={handleChange} className={fieldClass} /></div>
            <div><label htmlFor="highestEducation" className={labelClass}>Highest Education</label><select id="highestEducation" name="highestEducation" value={form.highestEducation} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="less_than_hs">Less than high school</option><option value="hs_ged">High school / GED / HSE</option><option value="some_college">Some college</option><option value="associate">Associate degree</option><option value="bachelor_plus">Bachelor degree or higher</option></select></div>
            <div><label htmlFor="militaryConnected" className={labelClass}>Military Connected?</label><select id="militaryConnected" name="militaryConnected" value={form.militaryConnected} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></div>
            <div><label htmlFor="felonRecord" className={labelClass}>Criminal Record?</label><select id="felonRecord" name="felonRecord" value={form.felonRecord} onChange={handleChange} className={fieldClass}><option value="">Prefer not to answer / Select</option><option value="none">No</option><option value="misdemeanor">Misdemeanor</option><option value="felony">Felony</option></select></div>
            {form.felonRecord && form.felonRecord !== 'none' && <div><label htmlFor="felonDetails" className={labelClass}>Record Details / Reentry Support Needed</label><input id="felonDetails" name="felonDetails" value={form.felonDetails} onChange={handleChange} className={fieldClass} /></div>}
            <div><label htmlFor="hasCaseManager" className={labelClass}>Do you have a Case Manager?</label><select id="hasCaseManager" name="hasCaseManager" value={form.hasCaseManager} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></div>
            {form.hasCaseManager === 'yes' && <div><label htmlFor="caseManagerAgency" className={labelClass}>Case Manager / Agency</label><input id="caseManagerAgency" name="caseManagerAgency" value={form.caseManagerAgency} onChange={handleChange} className={fieldClass} /></div>}
            <div><label htmlFor="transportationNeeds" className={labelClass}>Transportation Support Needed?</label><select id="transportationNeeds" name="transportationNeeds" value={form.transportationNeeds} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></div>
            <div><label htmlFor="childcareNeeds" className={labelClass}>Childcare Support Needed?</label><select id="childcareNeeds" name="childcareNeeds" value={form.childcareNeeds} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="yes">Yes</option><option value="no">No</option></select></div>
          </div>
          <div><label htmlFor="supportNeeds" className={labelClass}>Other Support Needs</label><textarea id="supportNeeds" name="supportNeeds" rows={3} value={form.supportNeeds} onChange={handleChange} className={fieldClass} placeholder="Housing, technology, uniforms, testing accommodations, scheduling, etc." /></div>
          <div><label htmlFor="goals" className={labelClass}>Career Goals</label><textarea id="goals" name="goals" rows={3} value={form.goals} onChange={handleChange} className={fieldClass} /></div>
          <div><label htmlFor="howDidYouHear" className={labelClass}>How did you hear about Elevate?</label><select id="howDidYouHear" name="howDidYouHear" value={form.howDidYouHear} onChange={handleChange} className={fieldClass}><option value="">Select</option><option value="workone">WorkOne / workforce agency</option><option value="referral">Referral</option><option value="google">Google / web search</option><option value="social">Social media</option><option value="community">Community event / organization</option><option value="employer">Employer</option><option value="other">Other</option></select></div>
        </section>
      )}

      {step === 5 && (
        <section className="space-y-5">
          <div>
            <h3 className="text-xl font-black text-slate-950">Identity verification</h3>
            <p className="mt-1 text-sm text-slate-700">We collect your identity information once, here on your application, so you are never asked for it again. You may use a Social Security number or an ITIN (Individual Taxpayer Identification Number) — select ITIN if you do not have a Social Security number. / Puede usar un número de Seguro Social o un ITIN; seleccione ITIN si no tiene número de Seguro Social. Your number is stored only as a secure verification record — never in plain text — and your ID images are kept in private storage. When your application is approved, your identity is verified automatically from this packet.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label htmlFor="taxIdType" className={labelClass}>Number Type / Tipo de número</label><select id="taxIdType" name="taxIdType" value={form.taxIdType} onChange={handleChange} className={fieldClass}><option value="ssn">Social Security number (SSN)</option><option value="itin">ITIN — no Social Security number / ITIN — sin número de Seguro Social</option><option value="later">Provide it later — Admissions will add it with me / Lo proporcionaré después — Admisiones lo agregará conmigo</option></select></div><div><label htmlFor="ssn" className={labelClass}>Social Security Number or ITIN{form.taxIdType === 'later' ? '' : ' *'}</label><input id="ssn" aria-label="Social Security Number or ITIN" name="ssn" required={form.taxIdType !== 'later'} disabled={form.taxIdType === 'later'} value={form.ssn} onChange={handleChange} className={fieldClass} inputMode="numeric" autoComplete="off" maxLength={11} placeholder="XXX-XX-XXXX" />{form.taxIdType === 'later' && <p className="mt-1 text-sm text-slate-600">You can submit now without the number. Admissions will collect it securely with you — never by email. / Puede enviar ahora sin el número. Admisiones lo recopilará de forma segura con usted — nunca por correo electrónico.</p>}</div>
            <div><label htmlFor="idType" className={labelClass}>Government-Issued ID Type *</label><select id="idType" name="idType" required value={form.idType} onChange={handleChange} className={fieldClass}><option value="drivers_license">Driver's license</option><option value="state_id">State ID</option><option value="passport">Passport</option><option value="military_id">Military ID</option></select></div>
            {form.idType !== 'passport' && <div><label htmlFor="idState" className={labelClass}>Issuing State *</label><input id="idState" aria-label="Issuing State" name="idState" required value={form.idState} onChange={handleChange} className={fieldClass} maxLength={2} placeholder="IN" /></div>}
            <div><label htmlFor="idExpiration" className={labelClass}>ID Expiration Date *</label><input id="idExpiration" aria-label="ID Expiration Date" type="date" name="idExpiration" required value={form.idExpiration} onChange={handleChange} className={fieldClass} /></div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="identityFront" className={labelClass}>ID Front *</label>
              <input id="identityFront" type="file" required accept={IDENTITY_DOCUMENT_ACCEPT} onChange={(event) => { setIdentityFront(event.target.files?.[0] ?? null); setResult(null); }} className="block w-full rounded-lg border border-slate-400 bg-white px-3 py-3 text-sm text-slate-950 file:mr-4 file:rounded-md file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:font-bold file:text-white" />
              {identityFront && <p className="mt-2 text-xs text-slate-700">Selected: {identityFront.name}</p>}
            </div>
            {form.idType !== 'passport' && (
              <div>
                <label htmlFor="identityBack" className={labelClass}>ID Back *</label>
                <input id="identityBack" type="file" required accept={IDENTITY_DOCUMENT_ACCEPT} onChange={(event) => { setIdentityBack(event.target.files?.[0] ?? null); setResult(null); }} className="block w-full rounded-lg border border-slate-400 bg-white px-3 py-3 text-sm text-slate-950 file:mr-4 file:rounded-md file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:font-bold file:text-white" />
                {identityBack && <p className="mt-2 text-xs text-slate-700">Selected: {identityBack.name}</p>}
              </div>
            )}
            <div>
              <label htmlFor="identitySelfie" className={labelClass}>Current Selfie *</label>
              <input id="identitySelfie" type="file" required accept={IDENTITY_DOCUMENT_ACCEPT} onChange={(event) => { setIdentitySelfie(event.target.files?.[0] ?? null); setResult(null); }} className="block w-full rounded-lg border border-slate-400 bg-white px-3 py-3 text-sm text-slate-950 file:mr-4 file:rounded-md file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:font-bold file:text-white" />
              {identitySelfie && <p className="mt-2 text-xs text-slate-700">Selected: {identitySelfie.name}</p>}
            </div>
          </div>
          <p className="text-xs text-slate-600">JPG, PNG, or WEBP; maximum 10 MB each. Take the photos in good light so the ID text is readable.</p>
        </section>
      )}

      {step === 6 && (
        <section className="space-y-5">
          <div><h3 className="text-xl font-black text-slate-950">Review and certify</h3><p className="mt-1 text-sm text-slate-700">Review the key information below before submission.</p></div>
          <div className="grid gap-3 rounded-xl bg-slate-50 p-5 text-sm text-slate-900 sm:grid-cols-2">
            <p><strong>Applicant:</strong> {form.firstName} {form.lastName}</p>
            <p><strong>Program:</strong> {PROGRAMS.find((p) => p.value === form.program)?.label || form.program}</p>
            <p><strong>Email:</strong> {form.email}</p>
            <p><strong>Phone:</strong> {form.phone}</p>
            <p><strong>Location:</strong> {form.city}, {form.state} {form.zipCode}</p>
            <p><strong>{isApprenticeship ? "Payment:" : "Funding:"}</strong> {fundingSourceLabel(form.fundingSource)}</p>
            {isApprenticeship && <p><strong>Host Shop:</strong> {form.hasHostShop === 'yes' ? form.hostShopName || 'Yes' : form.hasHostShop || 'Not provided'}</p>}
            {isApprenticeship && transferHoursClaimed > 0 && <p><strong>Transfer Hours:</strong> {transferHoursClaimed.toLocaleString()} claimed — evidence: {transferHoursDocument?.name || 'required'}</p>}
          </div>
          <label className="flex items-start gap-3 rounded-xl border border-slate-300 p-4 text-sm font-semibold leading-6 text-slate-900">
            <input type="checkbox" checked={consentAcknowledged} onChange={(event) => setConsentAcknowledged(event.target.checked)} className="mt-1 h-5 w-5 shrink-0" />
            <span>I certify that the information provided is accurate to the best of my knowledge. I authorize Elevate for Humanity to use this information for admissions, program placement, funding coordination, credential verification, and necessary communication with workforce or training partners involved in my enrollment. {stateFunded ? 'I understand that admissions must verify funding and approve my enrollment.' : applicationIntent === 'enrollment' ? 'I understand that submitting this full application activates my enrollment and dashboard — for self-pay students, on verified payment; for funded applicants, on funding verification. Required onboarding and any training placement must be completed before training begins.' : 'I understand that intake does not activate enrollment or a dashboard.'} Public funding is not guaranteed.</span>
          </label>
        </section>
      )}

      {result?.error && <div role="alert" className="mt-6 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm font-bold text-red-950">{result.error}</div>}

      <div className="mt-8 flex flex-col-reverse gap-3 border-t border-slate-200 pt-6 sm:flex-row sm:justify-between">
        {step > 1 ? <button type="button" onClick={previousStep} className="min-h-12 w-full rounded-xl border-2 border-slate-300 px-6 py-3 font-bold text-slate-900 sm:w-auto">Back</button> : <span />}
        {step < 6 ? <button key="continue" type="button" onClick={nextStep} className="min-h-12 w-full rounded-xl bg-brand-red-600 px-6 py-3 font-extrabold text-white hover:bg-brand-red-700 sm:w-auto">Continue</button> : <button key="submit" type="submit" disabled={submitting || paymentRequired} className="min-h-12 w-full rounded-xl bg-brand-red-600 px-6 py-3 font-extrabold text-white hover:bg-brand-red-700 disabled:cursor-not-allowed disabled:bg-slate-600 sm:w-auto">{submitting ? 'Submitting…' : stateFunded ? 'Submit Application for Review' : paymentRequired ? 'Payment Required to Submit' : applicationIntent === 'enrollment' ? 'Submit Full Enrollment Application' : 'Submit Intake Application'}</button>}
      </div>
    </form>
  );
}
