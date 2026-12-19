/**
 * Submit-outcome honesty (Dec 18, 2026 E2E defects 4–5):
 *
 * Run 1 of the live Spanish test completed the interview, certified, and
 * submitted with SSN + all uploads — the application record WAS created,
 * but the follow-up interview-link step failed and the applicant was
 * shown "PARIS could not process the application interview" (in English,
 * inside the Spanish UI). Retries then hit the duplicate-application
 * message, which pointed at a status check that did not work for her.
 *
 * These tests drive the real workspace component in Spanish:
 *  - when the record saves but the link step fails (twice), the
 *    applicant sees the RECEIVED confirmation with her reference number
 *    and the remaining step named — never the generic error;
 *  - when the server reports a genuine active duplicate, the applicant
 *    sees the Spanish duplicate panel with the reference number, the
 *    working status-tracker link, and the Admissions phone.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ParisApplicationWorkspace from '@/apps/marketing/app/apply/student/interview/ParisApplicationWorkspace';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/voice/useNaturalVoice', () => ({
  useNaturalVoice: () => ({ play: vi.fn(), stop: vi.fn() }),
}));
vi.mock('@/apps/marketing/app/apply/student/interview/ApplicationDocumentsPanel', () => ({
  default: () => null,
}));

const READY_SESSION_ES = {
  ok: true,
  projectId: 'session-es-1',
  state: {
    locale: 'es',
    answers: {
      firstName: 'Michelle',
      lastName: 'Pavon',
      dateOfBirth: '1990-01-01',
      email: 'michelle@example.com',
      phone: '3175550100',
      address: '123 Main Street',
      city: 'Indianapolis',
      state: 'IN',
      zipCode: '46204',
      program: 'cosmetology-apprenticeship',
      goals: 'Trabajar como cosmetóloga',
      fundingSource: 'self_pay',
      employmentStatus: 'unemployed',
      highestEducation: 'hs_ged',
      hasHostShop: 'no',
      transferHours: '0',
      idType: 'drivers_license',
      idState: 'IN',
      idExpiration: '2030-01-31',
      applicationCertification: 'yes',
    },
  },
  progress: { percent: 100, required: ['firstName'], complete: ['firstName'] },
  nextQuestion: null,
  readyForSubmission: true,
  applicationPayload: {
    firstName: 'Michelle',
    lastName: 'Pavon',
    email: 'michelle@example.com',
    phone: '3175550100',
    program: 'cosmetology-apprenticeship',
    programSlug: 'cosmetology-apprenticeship',
  },
  messages: [],
  events: [],
};

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function stubFetch(mode: 'link-fails' | 'duplicate') {
  const linkAttempts = { count: 0 };
  const fetchMock = vi.fn(async (url: unknown, init?: { method?: string; body?: string }) => {
    const target = String(url);
    if (target === '/api/paris/application-interview' && init?.method !== 'POST') {
      return jsonResponse({ ok: false, error: 'No resumable application interview found' });
    }
    if (target === '/api/paris/application-interview') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (body.action === 'start') return jsonResponse(READY_SESSION_ES);
      if (body.action === 'link_application') {
        linkAttempts.count += 1;
        return jsonResponse(
          { ok: false, error: 'PARIS could not process the application interview' },
          500,
        );
      }
      return jsonResponse(READY_SESSION_ES);
    }
    if (target === '/api/applications/identity-document') {
      return jsonResponse({ documentId: 'doc-1' });
    }
    if (target === '/api/applications') {
      if (mode === 'duplicate') {
        return jsonResponse(
          {
            ok: false,
            duplicate: true,
            error:
              'Ya existe una solicitud activa para este programa. Su número de referencia es EFH-DUP1. Puede consultar su estado en /apply/track?id=EFH-DUP1 con ese número y su correo electrónico — no necesita una cuenta ni contraseña. Si necesita hacer cambios, llame a Admisiones al PHONE-123. No es necesario enviar otra solicitud.',
            referenceNumber: 'EFH-DUP1',
            publicStatusToken: 'token-dup',
            statusUrl: '/apply/track?id=EFH-DUP1',
            admissionsPhone: 'PHONE-123',
          },
          409,
        );
      }
      return jsonResponse({
        ok: true,
        id: 'app-saved-1',
        referenceNumber: 'EFH-TEST1',
        program: 'cosmetology-apprenticeship',
      });
    }
    throw new Error(`Unexpected fetch: ${target}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, linkAttempts };
}

async function driveToSubmit(mode: 'link-fails' | 'duplicate') {
  const stub = stubFetch(mode);
  const { container } = render(<ParisApplicationWorkspace programs={[]} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Continuar en español' }));
  const ssnInput = await screen.findByPlaceholderText('XXX-XX-XXXX');
  fireEvent.change(ssnInput, { target: { value: '123-45-6789' } });
  const fileInputs = container.querySelectorAll('input[type="file"]');
  expect(fileInputs.length).toBe(3);
  for (const input of fileInputs) {
    fireEvent.change(input, {
      target: { files: [new File(['image'], 'id.png', { type: 'image/png' })] },
    });
  }
  fireEvent.click(screen.getByRole('button', { name: /Enviar solicitud para revisión/ }));
  return stub;
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PARIS interview submit outcomes', () => {
  it('shows the received confirmation — not the generic error — when the record saved but the link step fails', async () => {
    const { linkAttempts } = await driveToSubmit('link-fails');
    expect(await screen.findByText('Solicitud recibida')).toBeInTheDocument();
    expect(screen.getByText('EFH-TEST1')).toBeInTheDocument();
    expect(
      screen.getByText(/vincular el registro de su entrevista con su solicitud/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/PARIS could not process/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No se pudo enviar la solicitud/)).not.toBeInTheDocument();
    // The link step was retried once before the receipt was shown.
    await waitFor(() => expect(linkAttempts.count).toBe(2));
    // The status tracker is offered with the reference number.
    expect(
      screen.getByRole('link', { name: 'Consultar el estado de su solicitud' }),
    ).toHaveAttribute('href', '/apply/track?id=EFH-TEST1');
  });

  it('renders the duplicate panel in Spanish with reference, tracker link, and Admissions phone', async () => {
    await driveToSubmit('duplicate');
    expect(
      await screen.findByText('Ya tiene una solicitud para este programa'),
    ).toBeInTheDocument();
    expect(screen.getByText(/EFH-DUP1/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Consultar el estado de su solicitud' }),
    ).toHaveAttribute('href', '/apply/track?id=EFH-DUP1');
    expect(screen.getByRole('link', { name: /Llamar a Admisiones/ })).toHaveAttribute(
      'href',
      'tel:123',
    );
    expect(screen.queryByText(/Application could not be submitted/)).not.toBeInTheDocument();
  });
});
