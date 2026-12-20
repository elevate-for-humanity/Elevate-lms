import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import LessonProgressClient from '../../apps/lms/app/lms/courses/[courseId]/lessons/[lessonId]/LessonProgressClient';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe('separate manual theory timeclock', () => {
  it('records no theory on page-open and requires explicit start/stop without marking the lesson complete', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tracked: true,
        sessionId: 'real-session-response',
        weeklyActiveSeconds: 60,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <>
        <div id="theory-timeclock-slot" />
        <LessonProgressClient
          courseId="course"
          lessonId="lesson"
          lessonType="lesson"
          moduleOrder={1}
          passingScore={80}
          questions={[]}
        />
      </>,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Start theory timeclock' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Stop theory timeclock' })).not.toBeDisabled(),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      action: 'start',
      courseId: 'course',
      lessonId: 'lesson',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Stop theory timeclock' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      action: 'stop',
      sessionId: 'real-session-response',
      creditFinal: true,
    });
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/complete'))).toBe(false);
  });
});

it('allows restarting theory tracking after a completion attempt is rejected', async () => {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => ({
    ok: !url.endsWith('/complete'),
    json: async () =>
      url.endsWith('/complete')
        ? { error: 'Minimum time requirement not met', required: 90, actual: 30 }
        : { tracked: true, sessionId: 'session', weeklyActiveSeconds: 30 },
  }));
  vi.stubGlobal('fetch', fetchMock);
  render(
    <LessonProgressClient
      courseId="course"
      lessonId="lesson"
      lessonType="lesson"
      moduleOrder={1}
      passingScore={80}
      questions={[]}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start theory timeclock' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Stop theory timeclock' })).not.toBeDisabled(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Mark lesson complete' }));
  await screen.findByText(/1 minute more active study time.*Start theory timeclock/);
  expect(screen.getByRole('button', { name: 'Start theory timeclock' })).not.toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Start theory timeclock' }));
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.filter((call) => JSON.parse(call[1].body).action === 'start'),
    ).toHaveLength(2),
  );
  await screen.findByText(/Keep studying with the timeclock running/);
  fetchMock.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({
    ok: true,
    json: async () => ({ completed: true, lessonId: 'lesson' }),
  });
  fireEvent.click(screen.getByRole('button', { name: 'Mark lesson complete' }));
  await screen.findByText('Lesson completed and progress saved.');
  expect(screen.queryByText(/more active study time/)).toBeNull();
});

it('retries a disconnected stop using the same session before allowing another start', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ tracked: true, sessionId: 'retry-session', weeklyActiveSeconds: 60 }),
    })
    .mockRejectedValueOnce(new TypeError('Network disconnected'))
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <LessonProgressClient
      courseId="course"
      lessonId="lesson"
      lessonType="lesson"
      moduleOrder={1}
      passingScore={80}
      questions={[]}
    />,
  );
  const start = screen.getByRole('button', { name: 'Start theory timeclock' });
  const stop = screen.getByRole('button', { name: 'Stop theory timeclock' });
  fireEvent.click(start);
  await waitFor(() => expect(stop).not.toBeDisabled());
  fireEvent.click(stop);
  await screen.findByText('Theory timeclock could not stop. Select Stop to retry.');
  expect(start).toBeDisabled();
  expect(stop).not.toBeDisabled();
  fireEvent.click(stop);
  await waitFor(() => expect(start).not.toBeDisabled());
  expect(fetchMock.mock.calls.slice(1).map((call) => JSON.parse(call[1].body))).toEqual([
    { action: 'stop', sessionId: 'retry-session', creditFinal: true },
    { action: 'stop', sessionId: 'retry-session', creditFinal: true },
  ]);
});
