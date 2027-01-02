import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  appendAgenticMessage,
  createAgenticProject,
  listAgenticEvents,
  listAgenticMessages,
  loadAgenticProject,
  loadLatestAgenticProjectForUser,
  recordAgenticEvent,
  updateAgenticProjectMetadata,
} from '@/lib/agentic/project-service';
import { createClient } from '@/lib/supabase/server';
import { noResumableInterview } from '@/lib/paris/admissions/interview-response';
import { parseApplicationSessionCookie } from '@/lib/paris/admissions/application-session-cookie';
import {
  applyInterviewAnswer,
  applicationInterviewReadyForSubmission,
  calculateApplicationInterviewProgress,
  changePendingInterviewAnswer,
  confirmPendingInterviewAnswer,
  createApplicationInterviewState,
  getNextApplicationInterviewQuestion,
  interviewStateToApplicationPayload,
  type ApplicationInterviewLocale,
  type ApplicationInterviewState,
} from '@/lib/paris/admissions/interview-engine';
import { getVerifiedUser } from '@/lib/auth/resolve-session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const COOKIE_NAME = 'paris_application_resume';

const requestSchema = z.object({
  action: z.enum(['start', 'answer', 'confirm', 'change', 'locale', 'link_application']).default('answer'),
  message: z.string().trim().max(4000).optional(),
  locale: z.enum(['en', 'es']).optional(),
  inputMode: z.enum(['text', 'voice']).default('text'),
  applicationId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  resumeToken: z.string().min(20).max(200).optional(),
});

function readSessionCookie(request: NextRequest): { projectId: string; resumeToken: string } | null {
  return parseApplicationSessionCookie(request.cookies.get(COOKIE_NAME)?.value);
}

function stateFromMetadata(metadata: Record<string, unknown>, locale: ApplicationInterviewLocale): ApplicationInterviewState {
  const raw = metadata.applicationInterviewState;
  if (!raw || typeof raw !== 'object') return createApplicationInterviewState(locale);
  const state = raw as ApplicationInterviewState;
  return {
    ...createApplicationInterviewState(locale),
    ...state,
    locale,
    answers: state.answers ?? {},
    confirmed: Array.isArray(state.confirmed) ? state.confirmed : [],
  };
}

function assistantIntro(locale: ApplicationInterviewLocale) {
  return locale === 'es'
    ? 'Soy PARIS. Voy a guiarle por la solicitud paso a paso. Puede escribir o hablar, cambiar a inglés en cualquier momento y corregir cualquier respuesta antes de enviarla.'
    : 'I’m PARIS. I’ll guide you through the application one step at a time. You can type or speak, switch to Spanish at any time, and correct any answer before you submit.';
}

function requestsHumanReview(message: string | undefined): boolean {
  const value = (message || '').trim().toLowerCase();
  if (!value) return false;
  return /(talk|speak|connect|transfer|escalate).*(person|human|staff|advisor|counselor|admissions)|\b(person|human|staff member|advisor|counselor|admissions representative)\b/.test(value)
    || /(hablar|comunicar|conectar).*(persona|asesor|consejero|admisiones)|\b(una persona|un asesor|personal de admisiones)\b/.test(value);
}

function responsePayload(state: ApplicationInterviewState, projectId: string, messages: unknown[], events: unknown[]) {
  const progress = calculateApplicationInterviewProgress(state);
  const nextQuestion = getNextApplicationInterviewQuestion(state);
  return {
    ok: true,
    projectId,
    state,
    progress,
    nextQuestion,
    readyForSubmission: applicationInterviewReadyForSubmission(state),
    applicationPayload: applicationInterviewReadyForSubmission(state)
      ? interviewStateToApplicationPayload(state)
      : null,
    messages,
    events,
  };
}

async function authenticatedUserId(): Promise<string | null> {
  const auth = await createClient();
  const verifiedSession = await getVerifiedUser(auth);
  const data = { user: verifiedSession.user };
  const error = verifiedSession.error;
  if (error) {
    if (error.name === 'AuthSessionMissingError') return null;
    throw error;
  }
  return data.user?.id ?? null;
}

async function loadSession(request: NextRequest, body?: z.infer<typeof requestSchema>) {
  const userId = await authenticatedUserId();
  const cookie = readSessionCookie(request);
  const projectId = body?.projectId ?? cookie?.projectId;
  const resumeToken = body?.resumeToken ?? cookie?.resumeToken;

  // Explicit project requests from an authenticated user must belong to that
  // user. Anonymous resume stays token-bound to the browser session.
  // viaToken marks sessions resolved by the anonymous resume token (cookie or
  // request body) rather than by account ownership — the completed-interview
  // guard below applies only to those.
  if (projectId && userId) {
    const owned = await loadAgenticProject({ projectId, userId });
    if (owned) return { project: owned, resumeToken: null as string | null, viaToken: false };
  }
  if (projectId && resumeToken) {
    const project = await loadAgenticProject({ projectId, resumeToken });
    if (project) return { project, resumeToken, viaToken: true };
  }

  // After submission the database attaches the PARIS project to the provisioned
  // applicant user. This allows logout/login or a new browser to resume the same
  // application conversation without relying on the original anonymous cookie.
  if (userId) {
    const project = await loadLatestAgenticProjectForUser({ userId, targetType: 'application' });
    if (project) return { project, resumeToken: null as string | null, viaToken: false };
  }

  return null;
}

function interviewIsComplete(state: ApplicationInterviewState): boolean {
  // Complete means review-ready: every required answer present and the
  // certification confirmed — the same test responsePayload exposes as
  // readyForSubmission. (The engine still offers optional questions such
  // as referral after that point, so "no next question" never fires.)
  return applicationInterviewReadyForSubmission(state);
}

function clearResumeCookie(response: NextResponse): NextResponse {
  response.cookies.set(COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest) {
  try {
    const session = await loadSession(request);
    // A first-time visitor has no session to resume. That is the normal entry
    // path, not an error: answer 200 with ok:false so the browser does not log
    // a failed-resource console error for every fresh visit (the workspace
    // starts a new interview when ok is false). Returning 404 here used to fail
    // the public-site runtime audit on /apply/student on every run.
    if (!session)
      return NextResponse.json(
        { ok: false, error: noResumableInterview },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    const locale = (session.project.locale === 'es' ? 'es' : 'en') as ApplicationInterviewLocale;
    const state = stateFromMetadata(session.project.metadata, locale);
    // A COMPLETED anonymous interview is closed (Dec 31, 2026 sweep fix).
    // The resume cookie lives 30 days on the browser, so any later visitor
    // on the same browser — a shared or library computer, a QA profile —
    // was handed the finished conversation, summary and all, as if it were
    // their own application. A token-resumed session that has no next
    // question is therefore not resumable: answer as a fresh visitor and
    // clear the cookie. In-progress anonymous interviews still resume, and
    // account-owned sessions are unaffected (viaToken is false for them).
    if (session.viaToken && interviewIsComplete(state)) {
      return clearResumeCookie(
        NextResponse.json(
          { ok: false, error: noResumableInterview },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        ),
      );
    }
    const [messages, events] = await Promise.all([
      listAgenticMessages(session.project.id),
      listAgenticEvents(session.project.id),
    ]);
    return NextResponse.json(responsePayload(state, session.project.id, messages, events), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('paris.application-interview.load.failed', error instanceof Error ? error.message : String(error));
    return NextResponse.json({ ok: false, error: 'Unable to resume the application interview' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  // Tracks the applicant's chosen language so even a failure response is
  // written in it — the generic error used to surface in English inside
  // the Spanish interview (live E2E, Dec 18, 2026).
  let failureLocale: ApplicationInterviewLocale = 'en';
  try {
    const body = requestSchema.parse(await request.json().catch(() => ({})));
    const requestedLocale = (body.locale ?? 'en') as ApplicationInterviewLocale;
    failureLocale = requestedLocale;

    if (body.action === 'start') {
      const existing = await loadSession(request, body);
      if (existing) {
        const locale = (existing.project.locale === 'es' ? 'es' : 'en') as ApplicationInterviewLocale;
        const state = stateFromMetadata(existing.project.metadata, locale);
        // Same completed-interview guard as GET: a token-resumed completed
        // interview is closed, so fall through and start a fresh one (the
        // creation below replaces the resume cookie).
        if (!existing.viaToken || !interviewIsComplete(state)) {
          const [messages, events] = await Promise.all([
            listAgenticMessages(existing.project.id),
            listAgenticEvents(existing.project.id),
          ]);
          return NextResponse.json(responsePayload(state, existing.project.id, messages, events), {
            headers: { 'Cache-Control': 'no-store' },
          });
        }
      }

      const state = createApplicationInterviewState(requestedLocale);
      const created = await createAgenticProject({
        targetType: 'application',
        title: requestedLocale === 'es' ? 'Solicitud de admisión' : 'Admissions application',
        originalPrompt: 'Guide the applicant from initial interest to a review-ready application.',
        locale: requestedLocale,
        metadata: { applicationInterviewState: state, interface: 'paris-application-interview' },
      });
      if (!created.resumeToken) throw new Error('Resume token was not created');
      const intro = assistantIntro(requestedLocale);
      await appendAgenticMessage({ projectId: created.project.id, role: 'assistant', content: intro, locale: requestedLocale, inputMode: 'system' });
      await recordAgenticEvent({ projectId: created.project.id, eventType: 'application.interview.started', summary: requestedLocale === 'es' ? 'Entrevista de solicitud iniciada' : 'Application interview started' });
      const [messages, events] = await Promise.all([
        listAgenticMessages(created.project.id),
        listAgenticEvents(created.project.id),
      ]);
      const response = NextResponse.json(responsePayload(state, created.project.id, messages, events), {
        headers: { 'Cache-Control': 'no-store' },
      });
      response.cookies.set(COOKIE_NAME, `${created.project.id}.${created.resumeToken}`, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
      return response;
    }

    const session = await loadSession(request, body);
    if (!session)
      return NextResponse.json(
        {
          ok: false,
          error:
            failureLocale === 'es'
              ? 'No se encontró la sesión de la entrevista de solicitud'
              : 'Application interview session not found',
        },
        { status: 404 },
      );

    let locale = (session.project.locale === 'es' ? 'es' : 'en') as ApplicationInterviewLocale;
    failureLocale = locale;
    let state = stateFromMetadata(session.project.metadata, locale);

    if (body.action === 'locale') {
      locale = requestedLocale;
      state = { ...state, locale };
      await updateAgenticProjectMetadata({ project: session.project, metadata: { applicationInterviewState: state }, locale });
      const notice = locale === 'es'
        ? 'Continuaremos en español. Sus respuestas anteriores siguen guardadas en la misma solicitud.'
        : 'We’ll continue in English. Your earlier answers are still saved in the same application.';
      await appendAgenticMessage({ projectId: session.project.id, role: 'assistant', content: notice, locale, inputMode: 'system' });
    } else if (body.action === 'confirm') {
      state = confirmPendingInterviewAnswer(state);
      await updateAgenticProjectMetadata({ project: session.project, metadata: { applicationInterviewState: state }, locale });
      await recordAgenticEvent({ projectId: session.project.id, eventType: 'application.answer.confirmed', summary: locale === 'es' ? 'Respuesta importante confirmada' : 'Important answer confirmed' });
    } else if (body.action === 'change') {
      state = changePendingInterviewAnswer(state);
      await updateAgenticProjectMetadata({ project: session.project, metadata: { applicationInterviewState: state }, locale });
    } else if (body.action === 'link_application') {
      if (!body.applicationId) return NextResponse.json({ ok: false, error: 'applicationId is required' }, { status: 400 });
      const updated = await updateAgenticProjectMetadata({
        project: session.project,
        targetId: body.applicationId,
        status: 'completed',
        metadata: { applicationInterviewState: state, submittedApplicationId: body.applicationId },
      });
      // The link itself is now saved and the application record exists.
      // Ancillary bookkeeping (the event log, the message reload) must
      // never turn that completed submission into a failure response —
      // on Dec 18, 2026 a failure here showed the applicant a generic
      // error AFTER her application had saved, and her retries then hit
      // the duplicate-application block.
      let messages: Awaited<ReturnType<typeof listAgenticMessages>> = [];
      let events: Awaited<ReturnType<typeof listAgenticEvents>> = [];
      try {
        await recordAgenticEvent({ projectId: session.project.id, eventType: 'application.submitted', summary: locale === 'es' ? 'Solicitud enviada para revisión' : 'Application submitted for review', payload: { applicationId: body.applicationId } });
        [messages, events] = await Promise.all([
          listAgenticMessages(updated.id),
          listAgenticEvents(updated.id),
        ]);
      } catch (bookkeepingError) {
        console.error('paris.application-interview.link_bookkeeping_failed', bookkeepingError instanceof Error ? bookkeepingError.message : String(bookkeepingError));
      }
      return NextResponse.json(responsePayload(state, updated.id, messages, events), { headers: { 'Cache-Control': 'no-store' } });
    } else {
      if (requestsHumanReview(body.message)) {
        const handoffAt = new Date().toISOString();
        await appendAgenticMessage({ projectId: session.project.id, role: 'user', content: body.message || '', locale, inputMode: body.inputMode, confirmed: true, metadata: { intent: 'human_review_required' } });
        await updateAgenticProjectMetadata({
          project: session.project,
          metadata: {
            applicationInterviewState: state,
            humanReviewRequired: true,
            humanReviewReason: 'Applicant requested staff assistance',
            humanReviewQueue: 'admissions',
            humanReviewRequestedAt: handoffAt,
          },
          locale,
        });
        await recordAgenticEvent({
          projectId: session.project.id,
          eventType: 'application.human_review_required',
          summary: locale === 'es' ? 'El solicitante pidió ayuda del personal de admisiones' : 'Applicant requested admissions staff assistance',
          payload: { reason: 'applicant_request', queue: 'admissions', requestedAt: handoffAt },
        });
        await appendAgenticMessage({
          projectId: session.project.id,
          role: 'assistant',
          content: locale === 'es'
            ? 'He marcado su solicitud para seguimiento humano por parte del equipo de admisiones. No voy a adivinar una respuesta que requiera revisión del personal. Puede continuar con la solicitud mientras espera.'
            : 'I marked your application for human follow-up by the admissions team. I will not guess at anything that requires staff review. You can continue the application while you wait.',
          locale,
          inputMode: 'system',
          metadata: { humanReviewRequired: true, queue: 'admissions' },
        });
      } else {
        const nextQuestion = getNextApplicationInterviewQuestion(state);
        if (!nextQuestion) {
          return NextResponse.json(responsePayload(state, session.project.id, await listAgenticMessages(session.project.id), await listAgenticEvents(session.project.id)), { headers: { 'Cache-Control': 'no-store' } });
        }
        if (!body.message) return NextResponse.json({ ok: false, error: 'An answer is required' }, { status: 400 });
        await appendAgenticMessage({ projectId: session.project.id, role: 'user', content: body.message, locale, inputMode: body.inputMode, confirmed: !nextQuestion.critical, metadata: { field: nextQuestion.field } });
        state = applyInterviewAnswer(state, nextQuestion.field, body.message, false);
        await updateAgenticProjectMetadata({ project: session.project, metadata: { applicationInterviewState: state }, locale });
        await recordAgenticEvent({ projectId: session.project.id, eventType: 'application.answer.received', summary: locale === 'es' ? 'Respuesta recibida' : 'Application answer received', payload: { field: nextQuestion.field, inputMode: body.inputMode, requiresConfirmation: nextQuestion.critical } });
      }
    }

    const next = getNextApplicationInterviewQuestion(state);
    if (next) {
      await appendAgenticMessage({ projectId: session.project.id, role: 'assistant', content: [next.prompt, next.help].filter(Boolean).join('\n\n'), locale, inputMode: 'system', metadata: { field: next.field, options: next.options ?? [] } });
    }
    const [messages, events] = await Promise.all([
      listAgenticMessages(session.project.id),
      listAgenticEvents(session.project.id),
    ]);
    return NextResponse.json(responsePayload(state, session.project.id, messages, events), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('paris.application-interview.failed', error instanceof Error ? error.message : String(error));
    if (error instanceof z.ZodError) {
      return NextResponse.json({ ok: false, error: 'Invalid interview request', details: error.issues }, { status: 400 });
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          failureLocale === 'es'
            ? 'PARIS no pudo procesar la entrevista de solicitud'
            : 'PARIS could not process the application interview',
      },
      { status: 500 },
    );
  }
}
