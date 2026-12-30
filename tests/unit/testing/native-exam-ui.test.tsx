import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NativeExam from '@/apps/lms/app/exams/native/[attemptId]/NativeExam';
vi.mock('@/components/exam/ExamMonitor', () => ({ default: () => null }));
const fixture = () => ({
  id: 'test-attempt',
  sessionId: 'test-session',
  expiresAt: new Date(Date.now() + 600000).toISOString(),
  acknowledgedAt: new Date().toISOString(),
  directoryOptOut: true,
  questions: [
    {
      position: 1,
      section: 'core',
      prompt: 'Synthetic nonofficial question',
      choices: ['Synthetic A', 'Synthetic B'],
      savedAnswer: 1,
    },
  ],
  notice: {
    program: 'Synthetic Program',
    programContact: 'program@example.test',
    proctor: 'Synthetic Proctor',
    proctorContact: 'proctor@example.test',
    resultsDue: '2027-01-29T12:00:00Z',
    cardDue: '2027-01-29T12:00:00Z',
  },
});
let value: any;
let failSave = false;
let calls: any[];
beforeEach(() => {
  value = fixture();
  calls = [];
  failSave = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        calls.push(body);
        if (body.action === 'checkpoint' && failSave)
          return { ok: false, json: async () => ({ error: 'Synthetic network failure' }) };
        if (body.action === 'acknowledge') {
          value.acknowledgedAt = new Date().toISOString();
          value.questions = fixture().questions;
        }
        if (body.action === 'submit') {
          value.submittedAt = new Date().toISOString();
          value.passed = true;
          value.sections = { core: { correct: 18, total: 25, passed: true } };
        }
        return { ok: true, json: async () => ({ data: true }) };
      }
      return { ok: true, json: async () => ({ data: value }) };
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('synthetic EPA candidate workflow', () => {
  it('restores server-saved answers and saves changed responses before submission', async () => {
    render(<NativeExam attemptId="test-attempt" />);
    const radio = await screen.findByRole('radio', { name: 'Synthetic B' });
    expect(radio).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Synthetic A' }));
    await waitFor(() =>
      expect(calls.find((c) => c.action === 'checkpoint')?.answers).toEqual([
        { position: 1, answer: 0 },
      ]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit exam' }));
    expect(await screen.findByText('Exam passed')).toBeInTheDocument();
    expect(screen.getByText(/program@example.test/)).toBeInTheDocument();
    expect(screen.getByText(/proctor@example.test/)).toBeInTheDocument();
    expect(calls.findIndex((c) => c.action === 'checkpoint')).toBeLessThan(
      calls.findIndex((c) => c.action === 'submit'),
    );
  });
  it('shows an unsaved warning and explicit retry when checkpoint delivery fails', async () => {
    failSave = true;
    render(<NativeExam attemptId="test-attempt" />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Synthetic A' }));
    expect(await screen.findByText(/Your latest changes are not saved/)).toBeInTheDocument();
    failSave = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry saving responses' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
  it('requires the candidate rules acknowledgment and records their own directory choice', async () => {
    value.acknowledgedAt = null;
    value.questions = [];
    render(<NativeExam attemptId="test-attempt" />);
    const proceed = await screen.findByRole('button', { name: 'Continue to examination' });
    expect(proceed).toBeDisabled();
    expect(screen.getByText(/name, city of residence/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /I opt out/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /I received the notice/ }));
    fireEvent.click(proceed);
    await screen.findByText('Synthetic nonofficial question', { exact: false });
    expect(calls.find((c) => c.action === 'acknowledge').directoryOptOut).toBe(false);
  });
  it('finalizes an expired acknowledged attempt once using the server-scoring route', async () => {
    value.expiresAt = new Date(Date.now() - 1000).toISOString();
    value.questions = [];
    render(<NativeExam attemptId="test-attempt" />);
    expect(await screen.findByText('Exam passed')).toBeInTheDocument();
    expect(calls.filter((c) => c.action === 'submit')).toHaveLength(1);
  });
});
