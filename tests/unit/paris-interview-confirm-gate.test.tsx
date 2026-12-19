/**
 * Confirm-gate dead-end regression (Dec 18, 2026):
 *
 * When a critical answer sat in pendingConfirmation, sendDraft() only
 * accepted the hard-coded yes/no word lists. Typing anything else — a
 * corrected name or date, Spanish prose, a voice transcript — showed the
 * red "Type Yes to confirm or Change to correct the answer." error,
 * discarded the input, and left the pending confirmation untouched, so
 * the applicant had no typed path forward (the dead-end behind Michelle
 * Pavon's stuck application).
 *
 * The fix ports two behaviours into sendDraft()'s pending-confirmation
 * branch:
 *  - a typed value equal (trimmed, case-insensitive) to the pending
 *    answer confirms it;
 *  - any other typed value is sent as a fresh answer, so the interview
 *    engine re-gates the corrected value with its own new
 *    pendingConfirmation before anything is saved.
 *
 * These tests drive the real workspace component against a fetch stub
 * that mirrors the application-interview route exactly: it holds one
 * engine state and applies the real interview-engine transitions
 * (applyInterviewAnswer / confirmPendingInterviewAnswer /
 * changePendingInterviewAnswer / getNextApplicationInterviewQuestion),
 * the same functions the route calls. No engine or route change is
 * needed for the corrected value to be re-gated.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParisApplicationWorkspace from '@/apps/marketing/app/apply/student/interview/ParisApplicationWorkspace';
import {
  applyInterviewAnswer,
  applicationInterviewReadyForSubmission,
  calculateApplicationInterviewProgress,
  changePendingInterviewAnswer,
  confirmPendingInterviewAnswer,
  createApplicationInterviewState,
  getNextApplicationInterviewQuestion,
  interviewStateToApplicationPayload,
  type ApplicationInterviewState,
} from '@/lib/paris/admissions/interview-engine';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ play: vi.fn(), stop: vi.fn() }),
}));
vi.mock('@/apps/marketing/app/apply/student/interview/ApplicationDocumentsPanel', () => ({
  default: () => null,
}));

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function createInterviewHarness() {
  let state: ApplicationInterviewState = createApplicationInterviewState('en');
  let messages: Array<{ id: string; role: string; content: string; input_mode?: string | null }> = [];
  let sequence = 0;
  const requests: Array<Record<string, unknown>> = [];

  function appendPromptMessage() {
    const next = getNextApplicationInterviewQuestion(state);
    if (!next) return;
    sequence += 1;
    messages = [
      ...messages,
      {
        id: `assistant-${sequence}`,
        role: 'assistant',
        content: [next.prompt, next.help].filter(Boolean).join('\n\n'),
        input_mode: 'system',
      },
    ];
  }

  function payload() {
    const progress = calculateApplicationInterviewProgress(state);
    const nextQuestion = getNextApplicationInterviewQuestion(state);
    const ready = applicationInterviewReadyForSubmission(state);
    return {
      ok: true,
      projectId: 'confirm-gate-session',
      state: {
        locale: state.locale,
        answers: state.answers,
        pendingConfirmation: state.pendingConfirmation ?? null,
      },
      progress: {
        percent: progress.percent,
        required: progress.required,
        complete: progress.complete,
      },
      nextQuestion: nextQuestion
        ? {
            field: nextQuestion.field,
            prompt: nextQuestion.prompt,
            ...(nextQuestion.help ? { help: nextQuestion.help } : {}),
            ...(nextQuestion.options ? { options: nextQuestion.options } : {}),
            required: nextQuestion.required,
            critical: nextQuestion.critical,
          }
        : null,
      readyForSubmission: ready,
      applicationPayload: ready ? interviewStateToApplicationPayload(state) : null,
      messages,
      events: [],
    };
  }

  const fetchMock = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
    const target = String(url);
    if (target !== '/api/paris/application-interview') {
      throw new Error(`Unexpected fetch: ${target}`);
    }
    if (init?.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'No resumable application interview found' });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    requests.push(body);
    if (body.action === 'start') {
      // Mirror the route: a fresh start creates the engine state in the
      // locale the applicant chose at the language gate.
      state = createApplicationInterviewState(body.locale === 'es' ? 'es' : 'en');
      messages = [];
      appendPromptMessage();
      return jsonResponse(payload());
    }
    if (body.action === 'locale') {
      state = { ...state, locale: body.locale === 'es' ? 'es' : 'en' };
      appendPromptMessage();
      return jsonResponse(payload());
    }
    if (body.action === 'confirm') {
      state = confirmPendingInterviewAnswer(state);
      appendPromptMessage();
      return jsonResponse(payload());
    }
    if (body.action === 'change') {
      state = changePendingInterviewAnswer(state);
      appendPromptMessage();
      return jsonResponse(payload());
    }
    if (body.action === 'answer') {
      const question = getNextApplicationInterviewQuestion(state);
      if (!question) return jsonResponse(payload());
      sequence += 1;
      messages = [
        ...messages,
        { id: `user-${sequence}`, role: 'user', content: String(body.message ?? ''), input_mode: 'text' },
      ];
      // The route answers against the current question — while a
      // confirmation is pending that question IS the pending field, so a
      // fresh answer re-gates through applyInterviewAnswer unchanged.
      state = applyInterviewAnswer(state, question.field, String(body.message ?? ''), false);
      appendPromptMessage();
      return jsonResponse(payload());
    }
    return jsonResponse(payload());
  });

  return { fetchMock, requests, getState: () => state };
}

async function expectVisible(text: string | RegExp) {
  await waitFor(() => expect(screen.queryAllByText(text).length).toBeGreaterThan(0));
}

function answerBox(label: string) {
  return screen.getByLabelText(label) as HTMLTextAreaElement;
}

function typeAndSend(label: string, sendLabel: string, value: string) {
  fireEvent.change(answerBox(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: sendLabel }));
}

async function startEnglish(harness: ReturnType<typeof createInterviewHarness>) {
  vi.stubGlobal('fetch', harness.fetchMock);
  render(<ParisApplicationWorkspace programs={[]} />);
  // A new interview opens on the bilingual language gate and starts the
  // session only in the chosen language.
  fireEvent.click(await screen.findByRole('button', { name: 'Continue in English' }));
  await expectVisible('What is your legal first name?');
}

async function startSpanish(harness: ReturnType<typeof createInterviewHarness>) {
  vi.stubGlobal('fetch', harness.fetchMock);
  render(<ParisApplicationWorkspace programs={[]} />);
  // Choosing Español at the language gate starts the session in Spanish
  // from the first question.
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar en español' }));
  await expectVisible('¿Cuál es su nombre legal?');
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PARIS interview confirm gate', () => {
  it('English: typing a corrected value replaces the pending confirmation, and confirming saves the correction', async () => {
    const harness = createInterviewHarness();
    await startEnglish(harness);

    typeAndSend('Type your answer…', 'Send', 'Michelle');
    await expectVisible(/please confirm: Michelle/);
    expect(harness.getState().pendingConfirmation).toEqual({ field: 'firstName', value: 'Michelle' });

    // The dead-end: a corrected value that is in neither word list.
    typeAndSend('Type your answer…', 'Send', 'Michele');
    await expectVisible(/please confirm: Michele/);
    expect(screen.queryByText('Type Yes to confirm or Change to correct the answer.')).not.toBeInTheDocument();
    // The correction went out as a fresh answer, not a confirm/change.
    expect(harness.requests).toContainEqual(expect.objectContaining({ action: 'answer', message: 'Michele' }));
    // The engine re-gated it: a NEW pendingConfirmation carries the
    // corrected value and nothing has been saved yet.
    expect(harness.getState().pendingConfirmation).toEqual({ field: 'firstName', value: 'Michele' });
    expect(harness.getState().answers.firstName).toBeUndefined();

    typeAndSend('Type your answer…', 'Send', 'yes');
    await expectVisible('What is your legal last name?');
    expect(harness.getState().answers.firstName).toBe('Michele');
    expect(harness.getState().confirmed).toContain('firstName');
    expect(harness.getState().pendingConfirmation).toBeNull();
  });

  it('English: typing the same value as the pending answer confirms it', async () => {
    const harness = createInterviewHarness();
    await startEnglish(harness);

    typeAndSend('Type your answer…', 'Send', 'Michelle');
    await expectVisible(/please confirm: Michelle/);

    // Same value, different case: confirms instead of re-answering.
    typeAndSend('Type your answer…', 'Send', 'michelle');
    await expectVisible('What is your legal last name?');
    expect(harness.requests).toContainEqual(expect.objectContaining({ action: 'confirm' }));
    expect(
      harness.requests.filter((request) => request.action === 'answer'),
    ).toEqual([expect.objectContaining({ action: 'answer', message: 'Michelle' })]);
    expect(harness.getState().answers.firstName).toBe('Michelle');
    expect(harness.getState().pendingConfirmation).toBeNull();
  });

  it('Spanish: typing a corrected value replaces the pending confirmation, and confirming saves the correction', async () => {
    const harness = createInterviewHarness();
    await startSpanish(harness);

    typeAndSend('Escriba su respuesta…', 'Enviar', 'Michelle');
    await expectVisible(/confirme: Michelle/);
    expect(harness.getState().pendingConfirmation).toEqual({ field: 'firstName', value: 'Michelle' });

    typeAndSend('Escriba su respuesta…', 'Enviar', 'Michele');
    await expectVisible(/confirme: Michele/);
    expect(
      screen.queryByText('Escriba Sí para confirmar o Cambiar para corregir la respuesta.'),
    ).not.toBeInTheDocument();
    expect(harness.requests).toContainEqual(expect.objectContaining({ action: 'answer', message: 'Michele' }));
    expect(harness.getState().pendingConfirmation).toEqual({ field: 'firstName', value: 'Michele' });
    expect(harness.getState().answers.firstName).toBeUndefined();

    typeAndSend('Escriba su respuesta…', 'Enviar', 'sí');
    await expectVisible('¿Cuál es su apellido legal?');
    expect(harness.getState().answers.firstName).toBe('Michele');
    expect(harness.getState().confirmed).toContain('firstName');
    expect(harness.getState().pendingConfirmation).toBeNull();
  });

  it('Spanish: typing the same value as the pending answer confirms it', async () => {
    const harness = createInterviewHarness();
    await startSpanish(harness);

    typeAndSend('Escriba su respuesta…', 'Enviar', 'Michelle');
    await expectVisible(/confirme: Michelle/);

    typeAndSend('Escriba su respuesta…', 'Enviar', 'Michelle');
    await expectVisible('¿Cuál es su apellido legal?');
    expect(harness.requests).toContainEqual(expect.objectContaining({ action: 'confirm' }));
    expect(
      harness.requests.filter((request) => request.action === 'answer'),
    ).toEqual([expect.objectContaining({ action: 'answer', message: 'Michelle' })]);
    expect(harness.getState().answers.firstName).toBe('Michelle');
    expect(harness.getState().pendingConfirmation).toBeNull();
  });
});
