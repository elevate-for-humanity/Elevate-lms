'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { interviewSession, noResumableInterview, type InterviewResponse } from '@/lib/paris/admissions/interview-response';
import { EMT_INQUIRY_HREF, isEmtInterviewSelection } from '@/lib/programs/emt-inquiry-only';
import { applicationProgramOptionLabel } from '@/lib/programs/application-program-options';
import {
  hostShopOptionLabel,
  resolveReferralShopId,
  type HostShopOption,
} from '@/lib/applications/host-shop-options';
import { applicationStatusTrackUrl } from '@/lib/applications/duplicate-application';
import {
  CheckCircle2,
  ChevronRight,
  FileText,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  UserRound,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useNaturalVoice } from '@/components/voice/useNaturalVoice';
import ApplicationDocumentsPanel from './ApplicationDocumentsPanel';
import {
  TRANSFER_HOURS_EVIDENCE_ACCEPT,
  uploadTransferHoursEvidence,
} from '@/lib/applications/upload-transfer-hours-evidence';
import {
  IDENTITY_DOCUMENT_ACCEPT,
  uploadIdentityDocument,
} from '@/lib/applications/upload-identity-document';

interface ProgramOption {
  slug: string;
  title: string;
}

const LABELS: Record<string, { en: string; es: string }> = {
  firstName: { en: 'First name', es: 'Nombre' },
  lastName: { en: 'Last name', es: 'Apellido' },
  dateOfBirth: { en: 'Date of birth', es: 'Fecha de nacimiento' },
  email: { en: 'Email', es: 'Correo electrónico' },
  phone: { en: 'Phone', es: 'Teléfono' },
  preferredContact: { en: 'Preferred contact', es: 'Contacto preferido' },
  address: { en: 'Address', es: 'Dirección' },
  city: { en: 'City', es: 'Ciudad' },
  state: { en: 'State', es: 'Estado' },
  zipCode: { en: 'ZIP code', es: 'Código postal' },
  program: { en: 'Program', es: 'Programa' },
  goals: { en: 'Career goal', es: 'Meta profesional' },
  fundingSource: { en: 'Funding path', es: 'Fuente de financiamiento' },
  hasWorkOneReferral: { en: 'WorkOne referral', es: 'Referido de WorkOne' },
  workoneCenter: { en: 'WorkOne center', es: 'Centro de WorkOne' },
  employmentStatus: { en: 'Employment', es: 'Empleo' },
  currentEmployer: { en: 'Current employer', es: 'Empleador actual' },
  highestEducation: { en: 'Education', es: 'Educación' },
  modalityPreference: { en: 'Training format', es: 'Formato de capacitación' },
  hasHostShop: { en: 'Host shop', es: 'Salón anfitrión' },
  hostShopName: { en: 'Host shop name', es: 'Nombre del salón anfitrión' },
  transferHours: { en: 'Transfer hours claimed', es: 'Horas de transferencia reclamadas' },
  transportationNeeds: { en: 'Transportation support', es: 'Apoyo de transporte' },
  childcareNeeds: { en: 'Childcare support', es: 'Apoyo de cuidado infantil' },
  supportNeeds: { en: 'Other support', es: 'Otro apoyo' },
  idType: { en: 'ID type', es: 'Tipo de identificación' },
  idState: { en: 'ID issuing state', es: 'Estado emisor' },
  idExpiration: { en: 'ID expiration', es: 'Vencimiento de la identificación' },
  referral: { en: 'Referred by', es: 'Recomendado por' },
  referralName: { en: 'Referring salon / employer', es: 'Salón / empleador que recomendó' },
  applicationCertification: { en: 'Application certification', es: 'Certificación de la solicitud' },
};

function makeIdempotencyKey(projectId: string) {
  return `${projectId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isApprenticeship(program: string | undefined) {
  return (program || '').toLowerCase().includes('apprentice');
}

function transferHours(value: string | undefined) {
  const parsed = Number.parseInt(value || '0', 10);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

const resumeUnavailable = 'Unable to resume the application interview. Please use the standard application.';

// AbortController is supported on older WebKit versions that lack the static
// AbortSignal.timeout helper. Bound both the request and response-body read;
// always clear the timer once the operation settles.
async function withInterviewDeadline<T>(
  timeoutMs: number,
  read: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await read(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function resumeInterview() {
  try {
    return await withInterviewDeadline(15000, async (signal) => {
      const response = await fetch('/api/paris/application-interview', {
        cache: 'no-store',
        signal,
      });
      if (!response.ok) throw new Error(resumeUnavailable);
      return await response.json();
    });
  } catch {
    // Transport failure, timeout, or an unreadable response is not proof that
    // a previous interview does not exist. Keep the standard intake available
    // and never display a browser-specific exception in place of recovery.
    throw new Error(resumeUnavailable);
  }
}

async function requestInterview(
  body: Record<string, unknown>,
  options?: { retryTransportOnce?: boolean },
): Promise<InterviewResponse> {
  return withInterviewDeadline(30000, async (signal) => {
    // Only a thrown fetch (network drop / abort before any response) may be
    // retried, and only where the caller opts in: an HTTP error response is a
    // server decision and throws below without a second attempt.
    let response: Response;
    try {
      response = await fetch('/api/paris/application-interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal,
        body: JSON.stringify(body),
      });
    } catch (error) {
      if (!options?.retryTransportOnce) throw error;
      response = await fetch('/api/paris/application-interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal,
        body: JSON.stringify(body),
      });
    }
    const data = await response.json().catch(() => null);
    const session = interviewSession.safeParse(data);
    if (!response.ok || !session.success) {
      throw new Error(typeof data?.error === 'string' ? data.error : 'PARIS could not continue the interview.');
    }
    return session.data;
  });
}

export default function ParisApplicationWorkspace({
  programs,
  hostShops = [],
  initialProgram,
  applicationIntent = 'inquiry',
  paymentSessionId = '',
  paymentPreference,
  fundingPreference,
}: {
  programs: ProgramOption[];
  hostShops?: HostShopOption[];
  initialProgram?: string;
  applicationIntent?: 'inquiry' | 'enrollment';
  paymentSessionId?: string;
  paymentPreference?: 'full' | 'plan' | 'bnpl';
  fundingPreference?: string;
}) {
  const router = useRouter();
  const [session, setSession] = useState<InterviewResponse | null>(null);
  const [awaitingLocale, setAwaitingLocale] = useState(false);
  const [startingLocale, setStartingLocale] = useState<'en' | 'es' | null>(null);
  const [input, setInput] = useState('');
  const [draftInputMode, setDraftInputMode] = useState<'text' | 'voice'>('text');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  // Submit outcomes that are NOT failures (Dec 18, 2026): once the
  // application record is saved, the applicant gets a receipt — even if
  // the follow-up interview-link step failed — and a genuine duplicate
  // gets its own panel with the status path, never the generic error.
  const [submitReceipt, setSubmitReceipt] = useState<{ referenceNumber?: string; pendingLink: boolean } | null>(null);
  const [duplicateInfo, setDuplicateInfo] = useState<{ message: string; statusUrl?: string | null; admissionsPhone?: string | null } | null>(null);
  const [listening, setListening] = useState(false);
  const [speechEnabled, setSpeechEnabled] = useState(false);
  const [transferEvidence, setTransferEvidence] = useState<File | null>(null);
  // Identity packet state lives ONLY in this component — the SSN is never
  // sent through the interview (its state is persisted) and never stored in
  // browser storage; it is merged into the submission payload once, below.
  const [identitySsn, setIdentitySsn] = useState('');
  const [identityTaxIdType, setIdentityTaxIdType] = useState<'ssn' | 'itin' | 'later'>('ssn');
  const [identityFront, setIdentityFront] = useState<File | null>(null);
  const [identityBack, setIdentityBack] = useState<File | null>(null);
  const [identitySelfie, setIdentitySelfie] = useState<File | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const initializedProgram = useRef(false);
  const spokenMessageId = useRef('');
  const parisVoice = useNaturalVoice();

  const locale = session?.state.locale ?? 'en';
  const t = useMemo(
    () =>
      locale === 'es'
        ? {
            title: 'Solicitud guiada por PARIS',
            subtitle: 'Responda por voz o texto. Sus respuestas se guardan mientras avanza.',
            summary: 'Resumen de la solicitud',
            documents: 'Documentos y requisitos',
            status: 'Progreso',
            send: 'Enviar',
            listening: 'Escuchando…',
            typeAnswer: 'Escriba su respuesta…',
            voiceDraft: 'Transcripción de voz lista. Revísela o corríjala y luego presione Enviar.',
            submit: 'Enviar solicitud para revisión',
            submitting: 'Enviando solicitud…',
            saved: 'Guardado automáticamente',
            requiredEvidence: 'Se requiere evidencia para las horas de transferencia reclamadas.',
            evidence: 'Evidencia de horas de transferencia',
            identityTitle: 'Verificación de identidad',
            identityBody: 'Ingrese su número de Seguro Social o su ITIN en este campo seguro y cargue su identificación oficial y una selfie. Si no tiene número de Seguro Social, puede usar su ITIN (número de identificación personal del contribuyente) — seleccione ITIN abajo. Su identidad se recopila una sola vez, aquí, y se verifica automáticamente cuando su solicitud sea aprobada. Su número nunca se guarda en el chat.',
            ssn: 'Número de Seguro Social o ITIN',
            taxIdType: 'Tipo de número',
            taxIdSsn: 'Número de Seguro Social (SSN)',
            taxIdItin: 'ITIN (sin número de Seguro Social)',
            taxIdLater: 'Lo proporcionaré después — Admisiones lo agregará conmigo',
            taxIdDeferredNote: 'Puede enviar su solicitud ahora sin el número. Admisiones lo recopilará de forma segura con usted — nunca por correo electrónico.',
            idFront: 'Frente de la identificación',
            idBack: 'Reverso de la identificación',
            selfie: 'Selfie actual',
            identityRequired: 'Ingrese su número de Seguro Social o su ITIN y cargue el frente de su identificación, el reverso (a menos que use un pasaporte) y una selfie antes de enviar.',
            review: 'PARIS puede ayudar a completar la solicitud, pero el personal autorizado toma las decisiones de admisión, financiamiento y aprobación.',
            language: 'Idioma',
            submitFailed: 'No se pudo enviar la solicitud.',
            receivedHeading: 'Solicitud recibida',
            receivedBody: 'Su solicitud se guardó y se envió a Admisiones para su revisión.',
            receivedPendingLink: 'Queda un paso de nuestro lado: vincular el registro de su entrevista con su solicitud. Admisiones lo completará — no necesita enviarla de nuevo.',
            referenceLabel: 'Número de referencia',
            trackStatus: 'Consultar el estado de su solicitud',
            duplicateHeading: 'Ya tiene una solicitud para este programa',
            callAdmissions: 'Llamar a Admisiones',
          }
        : {
            title: 'PARIS-guided application',
            subtitle: 'Answer by voice or text. Your progress is saved as you go.',
            summary: 'Application summary',
            documents: 'Documents & requirements',
            status: 'Progress',
            send: 'Send',
            listening: 'Listening…',
            typeAnswer: 'Type your answer…',
            voiceDraft: 'Voice transcription ready. Review or correct it, then press Send.',
            submit: 'Submit Intake Application',
            submitting: 'Submitting application…',
            saved: 'Saved automatically',
            requiredEvidence: 'Evidence is required for claimed transfer hours.',
            evidence: 'Transfer-hours evidence',
            identityTitle: 'Identity verification',
            identityBody: 'Enter your Social Security number or your ITIN in this secure field and upload your government ID and a selfie. If you do not have a Social Security number, you may use your ITIN (Individual Taxpayer Identification Number) instead — choose ITIN below. Your identity is collected once, here, and verified automatically when your application is approved. Your number is never kept in the chat.',
            ssn: 'Social Security number or ITIN',
            taxIdType: 'Number type',
            taxIdSsn: 'Social Security number (SSN)',
            taxIdItin: 'ITIN (no Social Security number)',
            taxIdLater: 'I will provide it later — Admissions will add it with me',
            taxIdDeferredNote: 'You can submit your application now without the number. Admissions will collect it securely with you — never by email.',
            idFront: 'ID front',
            idBack: 'ID back',
            selfie: 'Current selfie',
            identityRequired: 'Enter your Social Security number or ITIN and upload your ID front, ID back (unless you are using a passport), and a selfie before submitting.',
            review: 'PARIS can help complete the application, but authorized staff make admissions, funding, and approval decisions.',
            language: 'Language',
            submitFailed: 'Application could not be submitted.',
            receivedHeading: 'Application received',
            receivedBody: 'Your application has been saved and sent to Admissions for review.',
            receivedPendingLink: 'One step remains on our side: linking your interview record to your application. Admissions will complete it — you do not need to submit again.',
            referenceLabel: 'Reference number',
            trackStatus: 'Check your application status',
            duplicateHeading: 'You already have an application for this program',
            callAdmissions: 'Call Admissions',
          },
    [locale],
  );

  async function callInterview(body: Record<string, unknown>) {
    const data = await requestInterview(body);
    setSession(data);
    return data;
  }

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // resumeInterview throws resumeUnavailable on any failure — a
        // failed resume is not evidence that a saved interview is absent,
        // so no replacement session is started when the service is down.
        const resumed = await resumeInterview();
        const session = interviewSession.safeParse(resumed);
        if (session.success) {
          if (alive) setSession(session.data);
          return;
        }
        if (resumed?.ok !== false || resumed.error !== noResumableInterview) {
          throw new Error(resumeUnavailable);
        }
        // Only the successful no-session response permits a new interview.
        // A new interview no longer auto-starts in English (Dec 18, 2026):
        // the applicant first picks English or Español at the top of the
        // interview, and beginInterview starts the session in that
        // language, so every question, button, confirmation prompt, and
        // validation message is in the chosen language from the first
        // question on.
        if (alive) setAwaitingLocale(true);
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : 'Unable to start the application interview.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function beginInterview(choice: 'en' | 'es') {
    if (startingLocale) return;
    setStartingLocale(choice);
    setError('');
    try {
      // Starting a session is the composer's only start path. A transport
      // abort on that POST (the agentic-events circuit breaker tripping
      // under load, a dev-server restart) used to strand the interview on
      // the error panel with no composer at all; retry the start once on
      // a transport failure, mirroring the resume GET retry above. An
      // HTTP error from the route still fails on the first response.
      const data = await requestInterview({ action: 'start', locale: choice }, { retryTransportOnce: true });
      setSession(data);
      setAwaitingLocale(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to start the application interview. / No se pudo iniciar la entrevista de solicitud.',
      );
    } finally {
      setStartingLocale(null);
    }
  }

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [session?.messages.length]);

  useEffect(() => {
    if (!speechEnabled || !session?.messages.length) return;
    const latest = [...session.messages].reverse().find((message) => message.role === 'assistant');
    if (!latest || latest.id === spokenMessageId.current) return;
    spokenMessageId.current = latest.id;
    void parisVoice.play(latest.content, { style: 'assistant', rate: 0.96, allowBrowserFallback: false });
  }, [parisVoice, session?.messages, speechEnabled]);

  function toggleParisSpeech() {
    if (speechEnabled) {
      parisVoice.stop();
      setSpeechEnabled(false);
      return;
    }
    setSpeechEnabled(true);
    const latest = session?.messages ? [...session.messages].reverse().find((message) => message.role === 'assistant') : null;
    if (latest) {
      spokenMessageId.current = latest.id;
      void parisVoice.play(latest.content, { style: 'assistant', rate: 0.96, allowBrowserFallback: false });
    }
  }

  async function sendAnswer(value: string, inputMode: 'text' | 'voice' = 'text') {
    if (!value.trim() || sending) return;
    if (session?.nextQuestion?.field === 'program' && isEmtInterviewSelection(value)) {
      router.push(EMT_INQUIRY_HREF);
      return;
    }
    setSending(true);
    setError('');
    try {
      await callInterview({ action: 'answer', message: value, inputMode, locale });
      setInput('');
      setDraftInputMode('text');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save that answer.');
    } finally {
      setSending(false);
    }
  }

  useEffect(() => {
    if (!session || initializedProgram.current || !initialProgram) return;
    if (session.state.answers.program) {
      initializedProgram.current = true;
      return;
    }
    if (session.nextQuestion?.field !== 'program') return;
    initializedProgram.current = true;
    void sendAnswer(initialProgram, 'text');
    // This one-time initialization is gated by initializedProgram. Including
    // sendAnswer's render-local identity would retrigger the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, initialProgram]);

  async function sendDraft() {
    const value = input.trim();
    if (!value || sending) return;

    if (session?.state.pendingConfirmation) {
      const pendingAnswer = session.state.pendingConfirmation;
      const normalized = value.toLowerCase();
      if (normalized === pendingAnswer.value.trim().toLowerCase()) {
        setInput('');
        setDraftInputMode('text');
        await chooseAction('confirm');
        return;
      }
      if (['yes', 'y', 'confirm', 'correct', 'sí', 'si', 'confirmar', 'correcto'].includes(normalized)) {
        setInput('');
        setDraftInputMode('text');
        await chooseAction('confirm');
        return;
      }
      if (['no', 'n', 'change', 'edit', 'cambiar', 'editar', 'incorrect'].includes(normalized)) {
        setInput('');
        setDraftInputMode('text');
        await chooseAction('change');
        return;
      }
      // A typed value while a confirmation is pending replaces that pending
      // answer instead of dead-ending on a red error. The corrected value is
      // sent as a fresh answer, so the interview engine re-gates it with its
      // own pending confirmation before anything is saved.
      setInput('');
      setDraftInputMode('text');
      await sendAnswer(value, draftInputMode);
      return;
    }

    await sendAnswer(input, draftInputMode);
  }

  async function chooseAction(action: 'confirm' | 'change') {
    setSending(true);
    setError('');
    try {
      await callInterview({ action, locale });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update that answer.');
    } finally {
      setSending(false);
    }
  }

  async function switchLanguage(next: 'en' | 'es') {
    if (next === locale || sending) return;
    setSending(true);
    setError('');
    try {
      await callInterview({ action: 'locale', locale: next });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change language.');
    } finally {
      setSending(false);
    }
  }

  function startVoice() {
    if (typeof window === 'undefined') return;
    const w = window as unknown as {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Recognition) {
      setError(locale === 'es' ? 'Este navegador no admite reconocimiento de voz.' : 'This browser does not support speech recognition.');
      return;
    }
    const recognition = new Recognition();
    recognition.lang = locale === 'es' ? 'es-US' : 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = () => {
      setListening(false);
      setError(locale === 'es' ? 'No pude entender el audio. Inténtelo de nuevo o escriba su respuesta.' : 'I could not understand the audio. Try again or type your answer.');
    };
    recognition.onresult = (event: any) => {
      const transcript = String(event.results?.[0]?.[0]?.transcript || '').trim();
      setInput(transcript);
      setDraftInputMode('voice');
      setListening(false);
      // Do not persist speech automatically. The applicant must see and review
      // the transcription first, and may correct it before explicitly sending.
    };
    recognition.start();
  }

  async function submitApplication() {
    if (!session?.readyForSubmission || !session.applicationPayload || submitting) return;
    const answers = session.state.answers;
    if (isEmtInterviewSelection(answers.program)) {
      router.push(EMT_INQUIRY_HREF);
      return;
    }
    const claimed = transferHours(answers.transferHours);
    if (isApprenticeship(answers.program) && claimed > 0 && !transferEvidence) {
      setError(t.requiredEvidence);
      return;
    }
    // Identity packet (owner rule, Dec 7 2026): required on every PARIS
    // application, exactly as on the standard form. Tax-ID deferral
    // (owner rule, Dec 23 2026): an applicant who cannot provide an
    // SSN/ITIN right now may submit without the number — Admissions
    // collects it securely afterwards (never by email) and the server
    // records a staff follow-up on the application. Only the number
    // defers; the ID uploads stay required.
    const ssnDigits = identitySsn.replace(/\D/g, '');
    const passport = answers.idType === 'passport';
    const taxIdDeferred = identityTaxIdType === 'later';
    if ((!taxIdDeferred && ssnDigits.length !== 9) || !identityFront || !identitySelfie || (!passport && !identityBack)) {
      setError(t.identityRequired);
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      if (transferEvidence && claimed > 0) {
        await uploadTransferHoursEvidence({
          file: transferEvidence,
          email: answers.email,
          program: answers.program,
          hoursClaimed: claimed,
        });
      }
      const identityDocumentIds: string[] = [];
      const identityUploads: Array<{ part: 'front' | 'back' | 'selfie'; file: File | null }> = [
        { part: 'front', file: identityFront },
        { part: 'back', file: identityBack },
        { part: 'selfie', file: identitySelfie },
      ];
      for (const upload of identityUploads) {
        if (!upload.file) continue;
        if (upload.part === 'back' && passport) continue;
        const uploaded = await uploadIdentityDocument({
          file: upload.file,
          email: answers.email,
          program: answers.program,
          identityPart: upload.part,
          idType: answers.idType,
          idState: passport ? undefined : answers.idState,
          idExpiration: answers.idExpiration,
        });
        identityDocumentIds.push(uploaded.documentId);
      }
      const response = await fetch('/api/applications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Idempotency-Key': makeIdempotencyKey(session.projectId),
        },
        cache: 'no-store',
        body: JSON.stringify({
          ...session.applicationPayload,
          locale,
          applicationIntent,
          billingInvoiceId: paymentSessionId || undefined,
          ssn: taxIdDeferred ? '' : ssnDigits,
          taxIdType: identityTaxIdType,
          // When the referral answer is a picked host shop's exact picker
          // label, carry that shop record's id alongside the readable
          // referral value already in the payload.
          referralShopId: resolveReferralShopId(hostShops, answers.referral) || undefined,
          identityDocumentIds,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        id?: string;
        referenceNumber?: string;
        program?: string;
        error?: string;
        recordType?: string;
        nextStepUrl?: string;
        inquiryUrl?: string;
        duplicate?: boolean;
        statusUrl?: string | null;
        admissionsPhone?: string | null;
      };
      if (response.status === 409 && data.inquiryUrl === EMT_INQUIRY_HREF) {
        router.push(EMT_INQUIRY_HREF);
        return;
      }
      if (response.status === 409 && data.duplicate) {
        // A genuinely active application already exists: show its status
        // path (the server message carries the reference number, the
        // tracker link, and the Admissions phone, in this language).
        setDuplicateInfo({
          message: data.error || t.submitFailed,
          statusUrl: data.statusUrl,
          admissionsPhone: data.admissionsPhone,
        });
        return;
      }
      if (!response.ok || !data.ok || !data.id) throw new Error(data.error || t.submitFailed);
      if (data.recordType === 'lead') {
        if (!data.nextStepUrl?.startsWith('/enroll/'))
          throw new Error('Secure deposit checkout could not be opened.');
        router.push(data.nextStepUrl);
        return; // An inquiry ID must never be linked as an application.
      }
      // The application record is SAVED from here on. Linking the
      // interview record is a follow-up step: retry it once, and if it
      // still fails, show the saved application as received with the
      // remaining step named — never the generic failure. (Dec 18, 2026
      // E2E: the link step's error was shown as a submission failure
      // after the record had already been created.)
      let linked = true;
      try {
        await callInterview({ action: 'link_application', applicationId: data.id, locale });
      } catch {
        try {
          await callInterview({ action: 'link_application', applicationId: data.id, locale });
        } catch {
          linked = false;
        }
      }
      // The SSN has been captured server-side; drop it from component state.
      setIdentitySsn('');
      if (!linked) {
        setSubmitReceipt({ referenceNumber: data.referenceNumber, pendingLink: true });
        return;
      }
      const query = new URLSearchParams();
      if (data.referenceNumber) query.set('ref', data.referenceNumber);
      if (data.program) query.set('program', data.program);
      router.push(data.nextStepUrl?.startsWith('/') && !data.nextStepUrl.startsWith('//')
        ? data.nextStepUrl : `/apply/success${query.toString() ? `?${query.toString()}` : ''}`);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t.submitFailed);
    } finally {
      setSubmitting(false);
    }
  }

  const standardApplicationHref = `/apply/student/form?${new URLSearchParams({
    ...(initialProgram ? { program: initialProgram } : {}),
    intent: applicationIntent,
    ...(paymentPreference ? { payment: paymentPreference } : {}),
    ...(fundingPreference ? { funding: fundingPreference } : {}),
    ...(paymentSessionId ? { billing_invoice_id: paymentSessionId } : {}),
  })}`;

  if (loading) {
    return (
      <div className="flex min-h-[55vh] flex-col items-center justify-center gap-4 rounded-2xl border border-slate-200 bg-white p-4">
        <div role="status" className="flex items-center gap-3 text-sm font-bold text-slate-700">
          <Loader2 className="h-5 w-5 animate-spin" /> Preparing PARIS… / Preparando a PARIS…
        </div>
        <Link className="inline-flex min-h-11 items-center font-bold underline" href={standardApplicationHref}>
          Continue with the standard application / Continuar con la solicitud estándar
        </Link>
      </div>
    );
  }

  if (!session && awaitingLocale) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-2">
          <Languages className="h-5 w-5 text-brand-red-700" />
          <p className="text-lg font-black text-slate-950">Choose your language / Elija su idioma</p>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-700">
          Start your application in English or Spanish. Every question, button, confirmation, and
          message will use the language you choose — and you can switch at any time without losing
          your place.
        </p>
        <p className="mt-1 text-sm leading-6 text-slate-700" lang="es">
          Comience su solicitud en inglés o español. Todas las preguntas, botones, confirmaciones y
          mensajes usarán el idioma que elija, y puede cambiar en cualquier momento sin perder su
          lugar.
        </p>
        {error ? (
          <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>
        ) : null}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={startingLocale !== null}
            onClick={() => void beginInterview('en')}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-red-600 px-5 py-3 text-sm font-black text-white hover:bg-brand-red-700 disabled:opacity-60"
          >
            {startingLocale === 'en' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Continue in English
          </button>
          <button
            type="button"
            disabled={startingLocale !== null}
            onClick={() => void beginInterview('es')}
            lang="es"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-slate-900 bg-white px-5 py-3 text-sm font-black text-slate-950 hover:bg-slate-50 disabled:opacity-60"
          >
            {startingLocale === 'es' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Continuar en español
          </button>
        </div>
        <Link className="mt-5 inline-flex min-h-11 items-center font-bold underline" href={standardApplicationHref}>
          Use the standard form instead / Usar el formulario estándar
        </Link>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-red-900">
        <p role="alert">{error || 'Unable to start the application interview.'}</p>
        <Link className="mt-4 inline-block min-h-11 font-bold underline" href={standardApplicationHref}>Continue with the standard application / Continuar con la solicitud estándar</Link>
      </div>
    );
  }

  if (submitReceipt) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-emerald-950 sm:p-8">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 text-emerald-700" />
          <p className="text-lg font-black">{t.receivedHeading}</p>
        </div>
        <p className="mt-3 text-sm leading-6">{t.receivedBody}</p>
        {submitReceipt.referenceNumber ? (
          <p className="mt-3 text-sm">
            <span className="font-bold">{t.referenceLabel}:</span>{' '}
            <span className="font-mono font-bold">{submitReceipt.referenceNumber}</span>
          </p>
        ) : null}
        {submitReceipt.pendingLink ? (
          <p className="mt-3 text-sm leading-6">{t.receivedPendingLink}</p>
        ) : null}
        {submitReceipt.referenceNumber ? (
          <Link
            className="mt-5 inline-flex min-h-11 items-center rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-black text-white hover:bg-emerald-800"
            href={applicationStatusTrackUrl(submitReceipt.referenceNumber)}
          >
            {t.trackStatus}
          </Link>
        ) : null}
      </div>
    );
  }

  if (duplicateInfo) {
    return (
      <div className="rounded-2xl border border-amber-300 bg-amber-50 p-6 text-amber-950 sm:p-8">
        <p className="text-lg font-black">{t.duplicateHeading}</p>
        <p className="mt-3 text-sm leading-6">{duplicateInfo.message}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          {duplicateInfo.statusUrl ? (
            <Link
              className="inline-flex min-h-11 items-center rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-black text-white hover:bg-slate-700"
              href={duplicateInfo.statusUrl}
            >
              {t.trackStatus}
            </Link>
          ) : null}
          {duplicateInfo.admissionsPhone ? (
            <a
              className="inline-flex min-h-11 items-center rounded-xl border-2 border-slate-900 bg-white px-5 py-2.5 text-sm font-black text-slate-950 hover:bg-slate-50"
              href={`tel:${duplicateInfo.admissionsPhone.replace(/[^+\d]/g, '')}`}
            >
              {t.callAdmissions}: {duplicateInfo.admissionsPhone}
            </a>
          ) : null}
        </div>
      </div>
    );
  }

  const pending = session.state.pendingConfirmation;
  const pendingEmt = pending?.field === 'program' && isEmtInterviewSelection(pending.value);
  if (isEmtInterviewSelection(session.state.answers.program) || pendingEmt) {
    return (
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6">
        <h2 className="text-xl font-bold">
          {locale === 'es' ? 'Consultas sobre capacitación EMT' : 'EMT training inquiries'}
        </h2>
        <p>{locale === 'es' ? 'La inscripción y el pago no están disponibles.' : 'Enrollment and payment are not open.'}</p>
        <Link className="block font-bold text-blue-800 underline" href={EMT_INQUIRY_HREF}>
          {locale === 'es' ? 'Preguntar sobre capacitación EMT' : 'Ask about EMT training'}
        </Link>
        {pendingEmt && (
          <button
            type="button"
            className="block text-left font-bold text-blue-800 underline"
            disabled={sending}
            onClick={() => void chooseAction('change')}
          >
            {locale === 'es' ? 'Cambiar el programa en esta entrevista' : 'Change the program in this interview'}
          </button>
        )}
        {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
        <Link className="block text-blue-800 underline" href="/apply/student/form">
          {locale === 'es' ? 'Elegir otro programa en el formulario estándar' : 'Choose a different program in the standard form'}
        </Link>
      </section>
    );
  }

  const question = session.nextQuestion;
  const answers = session.state.answers;
  const claimed = transferHours(answers.transferHours);
  const showTransferUpload = isApprenticeship(answers.program) && claimed > 0;
  // Confirmation is the authoritative state after a critical answer. A
  // program confirmation keeps question.field as "program", so the program
  // picker must not override the Confirm/Change actions.
  const programOptions =
    !session.state.pendingConfirmation && question?.field === 'program'
      ? programs.map((program) => ({
          value: program.slug,
          label: applicationProgramOptionLabel(program, locale),
        }))
      : null;
  // Referral picker (Dec 18, 2026): the live host-shop records first (name +
  // area from each shop's own record; the stored answer is that exact label),
  // then the engine's "not listed" / "no one" fallbacks. Free text typed in
  // the composer is also accepted as the referral.
  const referralOptions =
    !session.state.pendingConfirmation && question?.field === 'referral'
      ? [
          ...hostShops.map((shop) => {
            const label = hostShopOptionLabel(shop);
            return { value: label, label };
          }),
          ...(question.options ?? []),
        ]
      : null;
  const options = session.state.pendingConfirmation
    ? question?.options ?? []
    : programOptions ?? referralOptions ?? question?.options ?? [];

  return (
    <>
    <div className="max-w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex min-w-0 flex-col items-stretch gap-3 border-b border-slate-200 bg-slate-950 px-4 py-4 text-white sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="min-w-0">
          <p className="text-base font-black leading-tight">{t.title}</p>
          <p className="mt-1 text-sm leading-5 text-slate-300">{t.subtitle}</p>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-2 min-[420px]:grid-cols-2 sm:flex sm:items-center sm:gap-3">
          <button
            type="button"
            onClick={toggleParisSpeech}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-bold text-white hover:bg-slate-800 sm:w-auto sm:text-xs"
            aria-pressed={speechEnabled}
          >
            {speechEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            {speechEnabled ? 'PARIS voice on' : 'Hear PARIS'}
          </button>
          <div className="hidden text-right sm:block">
            <p className="text-xs font-bold">{session.progress.percent}%</p>
            <p className="text-[11px] text-slate-400">{t.saved}</p>
          </div>
          <div className="flex min-w-0 items-center rounded-lg border border-slate-700 bg-slate-900 p-1" aria-label={t.language}>
            <Languages className="mx-2 h-4 w-4 text-slate-300" />
            <button type="button" onClick={() => void switchLanguage('en')} className={`min-w-0 flex-1 whitespace-nowrap rounded-md px-2 py-2 text-sm font-bold sm:text-xs ${locale === 'en' ? 'bg-white text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}>English</button>
            <button type="button" onClick={() => void switchLanguage('es')} className={`min-w-0 flex-1 whitespace-nowrap rounded-md px-2 py-2 text-sm font-bold sm:text-xs ${locale === 'es' ? 'bg-white text-slate-950' : 'text-slate-300 hover:bg-slate-800'}`}>Español</button>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-[1.05fr_0.95fr]">
        <section className="flex min-h-[34rem] min-w-0 flex-col border-b border-slate-200 sm:h-[min(72vh,720px)] sm:min-h-[520px] lg:border-b-0 lg:border-r">
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-slate-50 p-3 sm:space-y-4 sm:p-6"
            aria-label="Application interview conversation"
            aria-live="polite"
            tabIndex={0}
          >
            {session.messages.map((message) => (
              <div key={message.id} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-full rounded-2xl px-4 py-3 text-base leading-6 sm:max-w-[88%] sm:text-sm ${message.role === 'user' ? 'bg-brand-red-600 text-white' : 'border border-slate-200 bg-white text-slate-800 shadow-sm'}`}>
                  {message.role !== 'user' && <p className="mb-1 text-[11px] font-black uppercase tracking-wide text-brand-red-700">PARIS</p>}
                  <p className="whitespace-pre-line">{message.content}</p>
                  {message.input_mode === 'voice' && message.role === 'user' ? <p className="mt-1 text-[10px] text-red-100">Voice transcription</p> : null}
                </div>
              </div>
            ))}

            {question ? (
              <div className="rounded-2xl border border-brand-red-200 bg-white p-4 shadow-sm">
                <p className="text-sm font-black text-slate-950">{question.prompt}</p>
                {question.help ? <p className="mt-2 text-xs leading-5 text-slate-600">{question.help}</p> : null}
                {options.length ? (
                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    {options.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        disabled={sending}
                        onClick={() => {
                          if (option.value === 'confirm') void chooseAction('confirm');
                          else if (option.value === 'change') void chooseAction('change');
                          else void sendAnswer(option.value, 'text');
                        }}
                        className="rounded-xl border border-slate-300 bg-white px-4 py-3 text-left text-sm font-bold text-slate-800 hover:border-brand-red-500 hover:bg-red-50 disabled:opacity-50"
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {!session.readyForSubmission || session.state.pendingConfirmation ? (
            <div className="sticky bottom-0 z-10 border-t border-slate-200 bg-white p-4 shadow-[0_-8px_20px_rgba(15,23,42,0.08)] sm:p-5">
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={startVoice}
                  disabled={sending || listening}
                  className={`inline-flex h-12 w-12 flex-none items-center justify-center rounded-xl border ${listening ? 'border-brand-red-500 bg-red-50 text-brand-red-700' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                  aria-label={listening ? t.listening : 'Speak answer'}
                  title={locale === 'es' ? 'Responder usando el micrófono' : 'Answer using the microphone'}
                >
                  {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </button>
                <textarea
                  aria-label={t.typeAnswer}
                  value={input}
                  onChange={(event) => setInput(event.target.value.slice(0, 2000))}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void sendDraft();
                    }
                  }}
                  disabled={sending}
                  placeholder={
                    session.state.pendingConfirmation
                      ? (locale === 'es' ? 'Escriba Sí o Cambiar…' : 'Type Yes or Change…')
                      : (listening ? t.listening : t.typeAnswer)
                  }
                  className="min-h-12 max-h-32 min-w-0 flex-1 resize-y rounded-xl border-2 border-slate-400 px-4 py-3 text-base text-slate-950 focus:border-brand-red-600 focus:outline-none focus:ring-2 focus:ring-red-100 disabled:bg-slate-100"
                  rows={2}
                  maxLength={2000}
                />
                <button
                  type="button"
                  onClick={() => void sendDraft()}
                  disabled={sending || !input.trim()}
                  className="inline-flex h-12 w-12 flex-none items-center justify-center rounded-xl bg-brand-red-600 text-white hover:bg-brand-red-700 disabled:opacity-50"
                  aria-label={t.send}
                >
                  {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
                </button>
              </div>
              {draftInputMode === 'voice' && input.trim() ? (
                <p className="mt-2 text-xs font-medium text-slate-600" role="status">{t.voiceDraft}</p>
              ) : null}
              {error ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
            </div>
          ) : null}
        </section>

        <aside className="bg-white p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-black uppercase tracking-widest text-brand-red-700">{t.status}</p>
              <h2 className="mt-1 text-xl font-black text-slate-950">{t.summary}</h2>
            </div>
            <div className="text-right">
              <p className="text-2xl font-black text-slate-950">{session.progress.percent}%</p>
              <p className="text-[11px] text-slate-500">{session.progress.complete.length}/{session.progress.required.length}</p>
            </div>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-100">
            <div className="h-full rounded-full bg-brand-red-600 transition-all" style={{ width: `${session.progress.percent}%` }} />
          </div>

          <div
            role="region"
            aria-label={locale === 'es' ? 'Progreso de la solicitud' : 'Application progress'}
            tabIndex={0}
            className="mt-4 max-h-[24rem] space-y-2 overflow-y-auto overscroll-contain pr-1 sm:mt-6 lg:max-h-none lg:overflow-visible lg:pr-0"
          >
            {session.progress.required.map((field) => {
              const value = answers[field];
              const complete = session.progress.complete.includes(field);
              return (
                <div key={field} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3">
                  {complete ? <CheckCircle2 className="mt-0.5 h-4 w-4 flex-none text-emerald-600" /> : <ChevronRight className="mt-0.5 h-4 w-4 flex-none text-slate-400" />}
                  <div className="min-w-0">
                    <p className="text-xs font-black text-slate-800">{LABELS[field]?.[locale] || field}</p>
                    <p className="mt-0.5 break-words text-xs text-slate-600">{value || (locale === 'es' ? 'Pendiente' : 'Pending')}</p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-slate-700" />
              <p className="text-sm font-black text-slate-950">{t.documents}</p>
            </div>
            {showTransferUpload ? (
              <label className="mt-3 block text-xs font-bold text-slate-700">
                {t.evidence}
                <input
                  type="file"
                  accept={TRANSFER_HOURS_EVIDENCE_ACCEPT}
                  onChange={(event) => setTransferEvidence(event.target.files?.[0] || null)}
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
                <span className="mt-2 block font-normal leading-5 text-slate-500">{t.requiredEvidence}</span>
              </label>
            ) : (
              <p className="mt-2 text-xs leading-5 text-slate-600">{locale === 'es' ? 'PARIS mostrará requisitos adicionales cuando correspondan a su programa o ruta de financiamiento.' : 'PARIS will surface additional requirements when they apply to your program or funding path.'}</p>
            )}

            <div className="mt-5 border-t border-slate-200 pt-4">
              <p className="text-xs font-black text-slate-950">{t.identityTitle}</p>
              <p className="mt-2 text-xs leading-5 text-slate-600">{t.identityBody}</p>
              <label className="mt-3 block text-xs font-bold text-slate-700">
                {t.taxIdType}
                <select
                  value={identityTaxIdType}
                  onChange={(event) => setIdentityTaxIdType(event.target.value as 'ssn' | 'itin' | 'later')}
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950"
                >
                  <option value="ssn">{t.taxIdSsn}</option>
                  <option value="itin">{t.taxIdItin}</option>
                  <option value="later">{t.taxIdLater}</option>
                </select>
              </label>
              <label className="mt-3 block text-xs font-bold text-slate-700">
                {t.ssn}
                <input
                  type="password"
                  value={identitySsn}
                  onChange={(event) => setIdentitySsn(event.target.value.slice(0, 11))}
                  inputMode="numeric"
                  autoComplete="off"
                  disabled={identityTaxIdType === 'later'}
                  placeholder="XXX-XX-XXXX"
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-950"
                />
              </label>
              {identityTaxIdType === 'later' ? (
                <p className="mt-2 text-xs leading-5 text-slate-600">{t.taxIdDeferredNote}</p>
              ) : null}
              <label className="mt-3 block text-xs font-bold text-slate-700">
                {t.idFront}
                <input
                  type="file"
                  accept={IDENTITY_DOCUMENT_ACCEPT}
                  onChange={(event) => setIdentityFront(event.target.files?.[0] || null)}
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </label>
              {answers.idType !== 'passport' ? (
                <label className="mt-3 block text-xs font-bold text-slate-700">
                  {t.idBack}
                  <input
                    type="file"
                    accept={IDENTITY_DOCUMENT_ACCEPT}
                    onChange={(event) => setIdentityBack(event.target.files?.[0] || null)}
                    className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </label>
              ) : null}
              <label className="mt-3 block text-xs font-bold text-slate-700">
                {t.selfie}
                <input
                  type="file"
                  accept={IDENTITY_DOCUMENT_ACCEPT}
                  onChange={(event) => setIdentitySelfie(event.target.files?.[0] || null)}
                  className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </label>
            </div>
          </div>

          <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50 p-4 text-xs leading-5 text-blue-950">
            <div className="flex items-start gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 flex-none" /><p>{t.review}</p></div>
          </div>

          {applicationIntent === 'enrollment' ? (
            <div className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-4 text-sm font-bold leading-6 text-amber-950">
              Until payment is verified, this is saved only as an inquiry. Continue to secure deposit, full-payment, or eligible BNPL checkout.
            </div>
          ) : null}

          {session.readyForSubmission ? (
            <button
              type="button"
              onClick={() => void submitApplication()}
              disabled={submitting}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-red-600 px-5 py-3.5 text-sm font-black text-white hover:bg-brand-red-700 disabled:opacity-60"
            >
              {submitting ? <><Loader2 className="h-4 w-4 animate-spin" /> {t.submitting}</> : <><UserRound className="h-4 w-4" /> {applicationIntent === 'enrollment' ? 'Continue to secure enrollment' : t.submit}</>}
            </button>
          ) : null}
          {error && session.readyForSubmission ? <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
        </aside>
      </div>
    </div>
    {answers.program ? (
      <ApplicationDocumentsPanel key={session.projectId} locale={locale} />
    ) : null}
    </>
  );
}
