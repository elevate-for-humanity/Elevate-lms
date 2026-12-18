import { resolveParisEngine } from '@/lib/ai/paris-engine.mjs';
import { apprenticeshipPaymentError } from '@/lib/programs/apprenticeship-payment-policy';

/**
 * The admissions surface of the single Paris engine
 * (lib/ai/paris-engine.mjs, Item 1 unification): same engine id, same
 * identity, same server-side memory store as the portal and repair
 * surfaces. The interview state machine below is unchanged.
 */
export const PARIS_ADMISSIONS_ENGINE = resolveParisEngine('admissions');
import {
  fundingOptionsForProgram,
  fundingSourceLabel,
  workforceFundingOfferedFor,
} from '@/lib/programs/funding-options';

/** Slug → applicant-readable program name ("barber-apprenticeship" → "Barber Apprenticeship"). */
function programDisplayName(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}
export type ApplicationInterviewLocale = 'en' | 'es';

export type ApplicationInterviewField =
  | 'firstName'
  | 'lastName'
  | 'dateOfBirth'
  | 'email'
  | 'phone'
  | 'preferredContact'
  | 'address'
  | 'city'
  | 'state'
  | 'zipCode'
  | 'program'
  | 'goals'
  | 'fundingSource'
  | 'hasWorkOneReferral'
  | 'workoneCenter'
  | 'workoneAppointmentStatus'
  | 'workoneFundingStatus'
  | 'workoneNextStep'
  | 'workoneBarriers'
  | 'selfPayPreference'
  | 'employmentStatus'
  | 'currentEmployer'
  | 'highestEducation'
  | 'modalityPreference'
  | 'hasHostShop'
  | 'hostShopName'
  | 'transferHours'
  | 'transportationNeeds'
  | 'childcareNeeds'
  | 'supportNeeds'
  | 'idType'
  | 'idState'
  | 'idExpiration'
  | 'referral'
  | 'referralName'
  | 'applicationCertification';

export type ApplicationInterviewAnswers = Partial<Record<ApplicationInterviewField, string>>;

export interface ApplicationInterviewState {
  locale: ApplicationInterviewLocale;
  answers: ApplicationInterviewAnswers;
  confirmed: ApplicationInterviewField[];
  pendingConfirmation?: {
    field: ApplicationInterviewField;
    value: string;
  } | null;
  lastQuestionField?: ApplicationInterviewField | null;
}

export interface ApplicationInterviewQuestion {
  field: ApplicationInterviewField;
  prompt: string;
  help?: string;
  required: boolean;
  critical: boolean;
  options?: Array<{ value: string; label: string }>;
}

const TEXT = {
  en: {
    firstName: 'What is your legal first name?',
    lastName: 'What is your legal last name?',
    dateOfBirth: 'What is your date of birth?',
    email: 'What email address should we use for your application and updates?',
    phone: 'What phone number should we use to reach you?',
    preferredContact: 'How do you prefer that we contact you?',
    address: 'What is your current street address?',
    city: 'What city do you live in?',
    state: 'What state do you live in?',
    zipCode: 'What is your ZIP code?',
    program: 'Which program are you interested in?',
    goals: 'What are you hoping this training will help you accomplish?',
    fundingSource: 'How are you planning to pay for training?',
    hasWorkOneReferral: 'Have you already started the WorkOne referral or intake process?',
    workoneCenter: 'Which WorkOne office or workforce center are you working with?',
    workoneAppointmentStatus:
      'Have you scheduled or attended a WorkOne appointment? Tell us the date, or say not started.',
    workoneFundingStatus:
      'Is your WorkOne funding approved, denied, pending, or not yet requested?',
    workoneNextStep:
      'What remains in your WorkOne process? If denied, what reason were you given? You can say none.',
    workoneBarriers:
      'What is stopping you from completing WorkOne—for example transportation, scheduling, missing documents, or reaching your navigator? You can say none.',
    selfPayPreference:
      'If funding is unavailable, could you pay in full, would you need payment arrangements, or are you unable to self-pay? Financing availability and approval must be confirmed before payment.',
    employmentStatus: 'What is your current employment status?',
    currentEmployer:
      'Who is your current employer? You can say “none” if you are not currently employed.',
    highestEducation: 'What is the highest level of education you completed?',
    modalityPreference:
      'Do you prefer in-person, virtual, or hybrid training when the program allows it?',
    hasHostShop: 'Do you already have a host shop or employer for this apprenticeship?',
    hostShopName: 'What is the name of the host shop or employer?',
    transferHours:
      'Are you requesting credit for prior apprenticeship hours? If yes, tell me how many hours you are claiming.',
    transportationNeeds: 'Would transportation support help you participate in training?',
    childcareNeeds: 'Would childcare support help you participate in training?',
    supportNeeds: 'Is there any other support you want the admissions team to know you may need?',
    idType: 'What type of government-issued photo ID will you use for identity verification?',
    idState: 'Which state issued your ID? If you are using a passport, say passport.',
    idExpiration: 'What is the expiration date on your ID? You can use a format like 2030-01-31.',
    referral:
      'Who referred you to Elevate for Humanity? If a salon, barber shop, employer, or someone else sent you to us, choose them below or tell me their name. You can also say none.',
    referralName: 'What is the name of the salon, shop, employer, or person who referred you?',
    applicationCertification:
      'Before submission, do you certify that the information you provided is true and complete to the best of your knowledge and understand that supporting information may be verified?',
    fundingHelp:
      'Submitting this application does not guarantee workforce funding. WorkOne or the responsible funding agency determines participant eligibility and authorization.',
    transferHelp:
      'Claimed transfer hours require supporting evidence and sponsor review before any hours are credited.',
    certificationHelp:
      'Your confirmation is recorded with this application. It is not reused as a signature for any separate agreement that requires its own review and signature.',
    identityHelp:
      'Your identity is collected once, on this application, and verified automatically when your application is approved — you will not be asked for it again. You will also enter your Social Security number or ITIN in the secure field and upload photos of your ID and a selfie in the documents section; the number is never kept in this chat.',
    referralHelp:
      'This question is optional. If nobody referred you, choose “No one referred me” and we will continue.',
  },
  es: {
    firstName: '¿Cuál es su nombre legal?',
    lastName: '¿Cuál es su apellido legal?',
    dateOfBirth: '¿Cuál es su fecha de nacimiento?',
    email: '¿Qué correo electrónico debemos usar para su solicitud y las actualizaciones?',
    phone: '¿Qué número de teléfono debemos usar para comunicarnos con usted?',
    preferredContact: '¿Cómo prefiere que nos comuniquemos con usted?',
    address: '¿Cuál es su dirección actual?',
    city: '¿En qué ciudad vive?',
    state: '¿En qué estado vive?',
    zipCode: '¿Cuál es su código postal?',
    program: '¿Qué programa le interesa?',
    goals: '¿Qué espera lograr con esta capacitación?',
    fundingSource: '¿Cómo planea pagar la capacitación?',
    hasWorkOneReferral: '¿Ya comenzó el proceso de referido o admisión con WorkOne?',
    workoneCenter: '¿Con qué oficina de WorkOne o centro de fuerza laboral está trabajando?',
    workoneAppointmentStatus:
      '¿Programó o asistió a una cita de WorkOne? Indique la fecha o diga que no ha comenzado.',
    workoneFundingStatus:
      '¿Su financiamiento de WorkOne está aprobado, denegado, pendiente o aún no solicitado?',
    workoneNextStep:
      '¿Qué falta en su proceso de WorkOne? Si fue denegado, ¿qué motivo le dieron? Puede decir ninguno.',
    workoneBarriers:
      '¿Qué le impide completar WorkOne: transporte, horario, documentos o contactar a su asesor? Puede decir ninguno.',
    selfPayPreference:
      'Si no hay financiamiento, ¿podría pagar todo, necesita un plan de pagos o no puede pagar? La disponibilidad y aprobación deben confirmarse antes de pagar.',
    employmentStatus: '¿Cuál es su situación laboral actual?',
    currentEmployer:
      '¿Quién es su empleador actual? Puede decir “ninguno” si no trabaja actualmente.',
    highestEducation: '¿Cuál es el nivel educativo más alto que completó?',
    modalityPreference:
      '¿Prefiere capacitación presencial, virtual o híbrida cuando el programa lo permite?',
    hasHostShop: '¿Ya tiene un salón anfitrión o empleador para este aprendizaje?',
    hostShopName: '¿Cuál es el nombre del salón anfitrión o empleador?',
    transferHours:
      '¿Solicita crédito por horas previas de aprendizaje? Si es así, indique cuántas horas reclama.',
    transportationNeeds: '¿El apoyo de transporte le ayudaría a participar en la capacitación?',
    childcareNeeds: '¿El apoyo de cuidado infantil le ayudaría a participar en la capacitación?',
    supportNeeds:
      '¿Hay algún otro apoyo que quiera que el equipo de admisiones sepa que podría necesitar?',
    idType: '¿Qué tipo de identificación oficial con foto usará para verificar su identidad?',
    idState: '¿Qué estado emitió su identificación? Si usa un pasaporte, diga pasaporte.',
    idExpiration: '¿Cuál es la fecha de vencimiento de su identificación? Puede usar un formato como 2030-01-31.',
    referral:
      '¿Quién le recomendó Elevate for Humanity? Si un salón, una barbería, un empleador u otra persona le envió con nosotros, elíjalo abajo o dígame su nombre. También puede decir ninguno.',
    referralName: '¿Cuál es el nombre del salón, barbería, empleador o persona que le recomendó?',
    applicationCertification:
      'Antes de enviar, ¿certifica que la información proporcionada es verdadera y completa según su leal saber y entender y comprende que la información de respaldo puede verificarse?',
    fundingHelp:
      'Enviar esta solicitud no garantiza financiamiento laboral. WorkOne o la agencia responsable determina la elegibilidad y autorización del participante.',
    transferHelp:
      'Las horas de transferencia reclamadas requieren evidencia y revisión del patrocinador antes de que se acrediten.',
    certificationHelp:
      'Su confirmación queda registrada con esta solicitud. No se reutiliza como firma para acuerdos separados que requieran su propia revisión y firma.',
    identityHelp:
      'Su identidad se recopila una sola vez, en esta solicitud, y se verifica automáticamente cuando su solicitud sea aprobada; no se le volverá a pedir. También ingresará su número de Seguro Social o ITIN en el campo seguro y cargará fotos de su identificación y una selfie en la sección de documentos; el número nunca se guarda en este chat.',
    referralHelp:
      'Esta pregunta es opcional. Si nadie le recomendó, elija “Nadie me recomendó” y continuaremos.',
  },
} as const;

const CRITICAL_FIELDS = new Set<ApplicationInterviewField>([
  'firstName',
  'lastName',
  'dateOfBirth',
  'email',
  'phone',
  'address',
  'city',
  'state',
  'zipCode',
  'program',
  'fundingSource',
  'transferHours',
  'idType',
  'idState',
  'idExpiration',
  'applicationCertification',
]);

const BASE_REQUIRED: ApplicationInterviewField[] = [
  'firstName',
  'lastName',
  'dateOfBirth',
  'email',
  'phone',
  'address',
  'city',
  'state',
  'zipCode',
  'program',
  'goals',
  'fundingSource',
  'employmentStatus',
  'highestEducation',
  'idType',
  'idState',
  'idExpiration',
  'applicationCertification',
];

function normalized(value: string | undefined): string {
  return (value || '').trim().toLowerCase();
}

/**
 * Referral step sentinels (Dec 18, 2026). The referral question is optional
 * and never part of the required-field list: "none" is the applicant's skip,
 * and "not_listed" opens the free-text follow-up (referralName) so a shop
 * that is missing from the picker can still be named. Any other stored value
 * is the referral itself — a picked host shop's "Name — City, ST" label or a
 * name the applicant typed.
 */
export const REFERRAL_NONE = 'none';
export const REFERRAL_NOT_LISTED = 'not_listed';

/** The referral that lands on the application, or '' when there is none. */
export function referralFromAnswers(answers: ApplicationInterviewAnswers): string {
  const referral = (answers.referral || '').trim();
  if (!referral || referral === REFERRAL_NONE) return '';
  if (referral === REFERRAL_NOT_LISTED) return (answers.referralName || '').trim();
  return referral;
}

export function isApprenticeshipProgram(program: string | undefined): boolean {
  return normalized(program).includes('apprentice');
}

export function requiresWorkOne(fundingSource: string | undefined): boolean {
  const value = normalized(fundingSource);
  return value === 'wioa' || value === 'wrg' || value.includes('workforce ready');
}

export function claimedTransferHours(value: string | undefined): number {
  const parsed = Number.parseInt(value || '0', 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export function getRequiredInterviewFields(
  answers: ApplicationInterviewAnswers,
): ApplicationInterviewField[] {
  const fields = [...BASE_REQUIRED];
  if (requiresWorkOne(answers.fundingSource)) {
    fields.push('hasWorkOneReferral');
    if (normalized(answers.hasWorkOneReferral) === 'yes') fields.push('workoneCenter');
  }
  if (/cdl|truck/i.test(answers.program || '')) {
    fields.push(
      'hasWorkOneReferral',
      'workoneAppointmentStatus',
      'workoneFundingStatus',
      'workoneNextStep',
      'workoneBarriers',
      'selfPayPreference',
    );
    if (normalized(answers.hasWorkOneReferral) === 'yes') fields.push('workoneCenter');
  }
  if (isApprenticeshipProgram(answers.program)) {
    fields.push('hasHostShop', 'transferHours');
    if (normalized(answers.hasHostShop) === 'yes') fields.push('hostShopName');
  }
  return [...new Set(fields)];
}

export function calculateApplicationInterviewProgress(state: ApplicationInterviewState) {
  const required = getRequiredInterviewFields(state.answers);
  const complete = required.filter((field) => {
    const value = state.answers[field];
    return (
      Boolean(value?.trim()) &&
      !(field === 'fundingSource' && apprenticeshipPaymentError(state.answers.program, value)) &&
      (!CRITICAL_FIELDS.has(field) || state.confirmed.includes(field))
    );
  });
  const missing = required.filter((field) => !complete.includes(field));
  const percent = required.length ? Math.round((complete.length / required.length) * 100) : 0;
  return { percent, required, complete, missing };
}

function questionOptions(field: ApplicationInterviewField, locale: ApplicationInterviewLocale, answers: ApplicationInterviewAnswers) {
  const es = locale === 'es';
  switch (field) {
    case 'preferredContact':
      return [
        { value: 'phone', label: es ? 'Teléfono' : 'Phone' },
        { value: 'text', label: es ? 'Mensaje de texto' : 'Text message' },
        { value: 'email', label: es ? 'Correo electrónico' : 'Email' },
      ];
    case 'fundingSource': {
      // Owner rules, reconciled: (2026-11-28) a declared workforce-funding
      // path is accepted and routed to Admissions review — never rejected or
      // deposit-gated; (Dec 4, 2026, later and program-specific) beauty
      // programs are SELF-PAY ONLY and the WIOA/WRG options must not be
      // OFFERED for them. The shared funding-options module gates the offer
      // by the verified registry, so workforce options appear only for
      // programs they are verified for.
      const allOptions = [
        { value: 'wioa', label: 'WIOA / WorkOne' },
        { value: 'wrg', label: 'Workforce Ready Grant' },
        { value: 'employer', label: es ? 'Patrocinio del empleador' : 'Employer sponsorship' },
        { value: 'self_pay', label: es ? 'Pago personal' : 'Self-pay' },
        { value: 'payment_plan', label: es ? 'Plan de pagos' : 'Payment plan' },
        { value: 'not_sure', label: es ? 'No estoy seguro' : 'Not sure yet' },
      ];
      return fundingOptionsForProgram(answers.program, allOptions);
    }
    case 'hasWorkOneReferral':
    case 'hasHostShop':
      return [
        { value: 'yes', label: es ? 'Sí' : 'Yes' },
        { value: 'no', label: 'No' },
      ];
    case 'applicationCertification':
      return [
        { value: 'yes', label: es ? 'Sí, certifico' : 'Yes, I certify' },
        { value: 'no', label: es ? 'No, necesito revisar' : 'No, I need to review' },
      ];
    case 'referral':
      // The workspace prepends the live host-shop picker options (name +
      // area from the shop records) ahead of these two fallbacks.
      return [
        { value: REFERRAL_NOT_LISTED, label: es ? 'Mi salón no está en la lista' : "My shop isn't listed" },
        { value: REFERRAL_NONE, label: es ? 'Nadie me recomendó' : 'No one referred me' },
      ];
    case 'idType':
      return [
        { value: 'drivers_license', label: es ? 'Licencia de conducir' : "Driver's license" },
        { value: 'state_id', label: es ? 'Identificación estatal' : 'State ID' },
        { value: 'passport', label: es ? 'Pasaporte' : 'Passport' },
        { value: 'military_id', label: es ? 'Identificación militar' : 'Military ID' },
      ];
    case 'employmentStatus':
      return [
        { value: 'unemployed', label: es ? 'Desempleado' : 'Unemployed' },
        { value: 'part_time', label: es ? 'Medio tiempo' : 'Part-time' },
        { value: 'full_time', label: es ? 'Tiempo completo' : 'Full-time' },
        { value: 'student', label: es ? 'Estudiante' : 'Student' },
      ];
    case 'modalityPreference':
      return [
        { value: 'in_person', label: es ? 'Presencial' : 'In person' },
        { value: 'virtual', label: 'Virtual' },
        { value: 'hybrid', label: es ? 'Híbrido' : 'Hybrid' },
      ];
    default:
      return undefined;
  }
}

/** Display form of a stored answer: option-backed fields show their label,
 * never the raw stored slug ("wioa", "part_time", "barber-apprenticeship"). */
export function interviewAnswerDisplayValue(
  field: ApplicationInterviewField,
  value: string,
  locale: ApplicationInterviewLocale,
  answers: ApplicationInterviewAnswers,
): string {
  const options = questionOptions(field, locale, answers);
  const match = options?.find((option) => option.value === value);
  if (match) return match.label;
  if (field === 'fundingSource') return fundingSourceLabel(value);
  if (field === 'program') return programDisplayName(value);
  return value;
}

export function getNextApplicationInterviewQuestion(
  state: ApplicationInterviewState,
): ApplicationInterviewQuestion | null {
  if (state.pendingConfirmation) {
    const displayValue = interviewAnswerDisplayValue(
      state.pendingConfirmation.field,
      state.pendingConfirmation.value,
      state.locale,
      state.answers,
    );
    return {
      field: state.pendingConfirmation.field,
      prompt:
        state.locale === 'es'
          ? `Antes de guardar este dato importante, confirme: ${displayValue}`
          : `Before I save this important answer, please confirm: ${displayValue}`,
      required: true,
      critical: true,
      options: [
        { value: 'confirm', label: state.locale === 'es' ? 'Confirmar' : 'Confirm' },
        { value: 'change', label: state.locale === 'es' ? 'Cambiar' : 'Change' },
      ],
    };
  }

  const required = getRequiredInterviewFields(state.answers);
  const isMissing = (field: ApplicationInterviewField) =>
    !state.answers[field]?.trim() ||
    (field === 'fundingSource' && Boolean(apprenticeshipPaymentError(state.answers.program, state.answers.fundingSource))) ||
    (CRITICAL_FIELDS.has(field) && !state.confirmed.includes(field));
  // Required questions first — except certification, which stays last so the
  // optional referral step is offered before the applicant certifies.
  let next = required.find((field) => field !== 'applicationCertification' && isMissing(field));
  if (!next) {
    // Optional referral phase (Dec 18, 2026): asked once, never required,
    // never blocks submission. Any stored value — a picked shop, a typed
    // name, or the "none" skip — ends the phase; "not_listed" first opens
    // the free-text follow-up so an unlisted shop can still be named.
    if (!state.answers.referral?.trim()) {
      next = 'referral';
    } else if (
      state.answers.referral === REFERRAL_NOT_LISTED &&
      !state.answers.referralName?.trim()
    ) {
      next = 'referralName';
    } else if (required.includes('applicationCertification') && isMissing('applicationCertification')) {
      next = 'applicationCertification';
    }
  }
  if (!next) return null;

  const help =
    next === 'fundingSource'
      ? isApprenticeshipProgram(state.answers.program) ? workforceFundingOfferedFor(state.answers.program) ? state.locale === 'es' ? 'La matrícula del aprendizaje normalmente se paga por cuenta propia. Si tiene financiamiento de WIOA, WorkOne, WRG o un empleador, su solicitud pasa a revisión de Admisiones sin depósito.' : 'Apprenticeship tuition is normally self-pay. If you have WIOA, WorkOne, WRG, or employer funding, your application goes to Admissions review with no deposit required.' : state.locale === 'es' ? 'Este programa de aprendizaje es solo de pago personal: WIOA, WorkOne y la Workforce Ready Grant no lo cubren.' : 'This apprenticeship program is self-pay only — WIOA, WorkOne, and Workforce Ready Grant funding do not cover it.' : TEXT[state.locale].fundingHelp
      : next === 'transferHours'
        ? TEXT[state.locale].transferHelp
        : next === 'idType'
          ? TEXT[state.locale].identityHelp
          : next === 'referral' || next === 'referralName'
            ? TEXT[state.locale].referralHelp
            : next === 'applicationCertification'
              ? TEXT[state.locale].certificationHelp
              : undefined;

  return {
    field: next,
    prompt: TEXT[state.locale][next],
    help,
    required: next !== 'referral' && next !== 'referralName',
    critical: CRITICAL_FIELDS.has(next),
    options: questionOptions(next, state.locale, state.answers),
  };
}

export function applyInterviewAnswer(
  state: ApplicationInterviewState,
  field: ApplicationInterviewField,
  rawValue: string,
  confirmCritical = false,
): ApplicationInterviewState {
  const value = rawValue.trim();
  if (!value) return state;
  if (field === 'fundingSource' && apprenticeshipPaymentError(state.answers.program, value)) return { ...state, answers: { ...state.answers, fundingSource: '' }, confirmed: state.confirmed.filter((item) => item !== 'fundingSource'), pendingConfirmation: null, lastQuestionField: field };

  if (field === 'applicationCertification' && normalized(value) !== 'yes') {
    return {
      ...state,
      answers: { ...state.answers, applicationCertification: '' },
      confirmed: state.confirmed.filter((item) => item !== 'applicationCertification'),
      pendingConfirmation: null,
      lastQuestionField: field,
    };
  }

  if (CRITICAL_FIELDS.has(field) && !confirmCritical) {
    return {
      ...state,
      pendingConfirmation: { field, value },
      lastQuestionField: field,
    };
  }

  return {
    ...state,
    answers: { ...state.answers, [field]: value },
    confirmed: CRITICAL_FIELDS.has(field)
      ? [...new Set([...state.confirmed, field])]
      : state.confirmed,
    pendingConfirmation: null,
    lastQuestionField: field,
  };
}

export function confirmPendingInterviewAnswer(
  state: ApplicationInterviewState,
): ApplicationInterviewState {
  const pending = state.pendingConfirmation;
  if (!pending) return state;
  return applyInterviewAnswer(
    { ...state, pendingConfirmation: null },
    pending.field,
    pending.value,
    true,
  );
}

export function changePendingInterviewAnswer(
  state: ApplicationInterviewState,
): ApplicationInterviewState {
  if (!state.pendingConfirmation) return state;
  return {
    ...state,
    pendingConfirmation: null,
    lastQuestionField: state.pendingConfirmation.field,
  };
}

export function createApplicationInterviewState(
  locale: ApplicationInterviewLocale = 'en',
): ApplicationInterviewState {
  return { locale, answers: {}, confirmed: [], pendingConfirmation: null, lastQuestionField: null };
}

export function applicationInterviewReadyForSubmission(state: ApplicationInterviewState): boolean {
  return (
    calculateApplicationInterviewProgress(state).missing.length === 0 &&
    !state.pendingConfirmation &&
    normalized(state.answers.applicationCertification) === 'yes' &&
    state.confirmed.includes('applicationCertification')
  );
}

export function interviewStateToApplicationPayload(state: ApplicationInterviewState) {
  const a = state.answers;
  const referral = referralFromAnswers(a);
  const transferHours = claimedTransferHours(a.transferHours);
  const apprenticeship = isApprenticeshipProgram(a.program);
  const workOne = requiresWorkOne(a.fundingSource);
  const hasWorkOneReferral = normalized(a.hasWorkOneReferral);
  const needsWorkOneAppointment = workOne && hasWorkOneReferral === 'no';
  return {
    firstName: a.firstName,
    lastName: a.lastName,
    dateOfBirth: a.dateOfBirth,
    email: a.email,
    phone: a.phone,
    preferredContact: a.preferredContact || 'phone',
    address: a.address,
    city: a.city,
    state: a.state,
    zip: a.zipCode,
    zipCode: a.zipCode,
    program: a.program,
    programSlug: a.program,
    goals: a.goals,
    fundingType: a.fundingSource,
    funding: a.fundingSource,
    fundingEligibilityStatus: needsWorkOneAppointment ? 'needs_appointment' : undefined,
    hasWorkOneReferral: workOne ? a.hasWorkOneReferral : undefined,
    workoneCenter: workOne ? a.workoneCenter : undefined,
    workoneIntakeCompleted: workOne
      ? hasWorkOneReferral === 'yes'
        ? 'in_process'
        : 'not_started'
      : undefined,
    employmentStatus: a.employmentStatus,
    currentEmployer: a.currentEmployer,
    highestEducation: a.highestEducation,
    modalityPreference: a.modalityPreference,
    hasHostShop: apprenticeship ? a.hasHostShop : undefined,
    hostShopName: apprenticeship ? a.hostShopName : undefined,
    transferHours: apprenticeship ? String(transferHours) : '0',
    transportationNeeds: a.transportationNeeds,
    childcareNeeds: a.childcareNeeds,
    supportNeeds: [
      a.supportNeeds,
      ...(
        [
          'workoneAppointmentStatus',
          'workoneFundingStatus',
          'workoneNextStep',
          'workoneBarriers',
          'selfPayPreference',
        ] as const
      )
        .filter((field) => a[field])
        .map((field) => `${field}: ${a[field]}`),
    ]
      .filter(Boolean)
      .join('\n'),
    // Referral (Dec 18, 2026): the picked host shop's "Name — City, ST"
    // label or the free-text name from the not-listed follow-up. It rides
    // both as `referral` (stored in the application metadata by the
    // applications route) and as `howDidYouHear` (the route's existing
    // notes field, so it lands in support_notes). The workspace merges
    // referralShopId at submission when a listed shop was picked. Absent
    // entirely when the applicant had no referral — it never blocks.
    referral: referral || undefined,
    howDidYouHear: referral || undefined,
    preferredLanguage: state.locale,
    source: 'paris-application-interview',
    applicationCertification: true,
    // Identity packet (owner rule, Dec 7 2026): the ID details ride with the
    // application payload. The SSN never enters interview state — the
    // workspace collects it in a secure field and merges it at submission.
    idType: a.idType,
    idState: a.idType === 'passport' ? undefined : a.idState,
    idExpiration: a.idExpiration,
  };
}
