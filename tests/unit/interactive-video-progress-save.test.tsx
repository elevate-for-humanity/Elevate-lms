import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InteractiveVideoPlayer from '@/components/lms/InteractiveVideoPlayer';

// Regression coverage for repair 77bf21b0: the durable progress save
// (saveProgress -> learner_video_progress upsert) used to swallow the
// PostgREST error behind a generic banner, persist last_position_seconds
// from stale React state, and never retry. These tests drive the player as
// a real (non-preview) learner so the write path actually runs.
const mocks = vi.hoisted(() => {
  const makeChain = (listResult: unknown, singleResult: unknown) => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.order = () => chain;
    chain.maybeSingle = () => Promise.resolve(singleResult);
    chain.then = (
      onFulfilled: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(listResult).then(onFulfilled, onRejected);
    return chain;
  };
  return { upsert: vi.fn(), makeChain };
});

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'learner-1' } } }),
    },
    from: (table: string) => {
      if (table === 'learner_video_progress') {
        return {
          select: () =>
            mocks.makeChain({ data: null, error: null }, { data: null, error: null }),
          upsert: mocks.upsert,
        };
      }
      // Notes / quiz answers / checkpoint responses load empty.
      return {
        select: () => mocks.makeChain({ data: [], error: null }, { data: null, error: null }),
      };
    },
  }),
}));

vi.mock('@/lib/video/send-playback-event.mjs', () => ({
  sendPlaybackEvent: async () => ({ saved: true }),
}));

beforeEach(() => {
  mocks.upsert.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderLearnerPlayer() {
  const view = render(
    <InteractiveVideoPlayer
      videoUrl="/lesson.mp4"
      title="Infection Control Fundamentals"
      lessonId="lesson-5"
      courseId="course-1"
    />,
  );
  const video = view.container.querySelector('video')!;
  Object.defineProperty(video, 'duration', { configurable: true, value: 100 });
  return { view, video };
}

it('writes the explicit playback position on a successful progress save', async () => {
  mocks.upsert.mockResolvedValue({ data: null, error: null });
  const { video } = renderLearnerPlayer();

  video.currentTime = 10;
  fireEvent.timeUpdate(video);

  await waitFor(() => expect(mocks.upsert).toHaveBeenCalledTimes(1));
  const [payload, options] = mocks.upsert.mock.calls[0];
  expect(payload).toMatchObject({
    user_id: 'learner-1',
    course_id: 'course-1',
    lesson_id: 'lesson-5',
    progress_percent: 10,
    last_position_seconds: 10,
    completed: false,
  });
  expect(options).toEqual({ onConflict: 'user_id,lesson_id' });
  expect(screen.queryByText(/Playback progress could not be saved/)).toBeNull();
});

it('surfaces the real PostgREST error code after bounded retries when the save is rejected', async () => {
  mocks.upsert.mockResolvedValue({
    data: null,
    error: {
      code: '42501',
      message: 'new row violates row-level security policy for table "learner_video_progress"',
    },
  });
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { video } = renderLearnerPlayer();

  video.currentTime = 10;
  fireEvent.timeUpdate(video);

  const alert = await screen.findByRole('alert', {}, { timeout: 5000 });
  expect(alert).toHaveTextContent(
    'Playback progress could not be saved. Keep this page open and try again.',
  );
  expect(alert).toHaveTextContent('42501');
  // Initial attempt plus exactly two bounded retries.
  expect(mocks.upsert).toHaveBeenCalledTimes(3);
  expect(errorSpy).toHaveBeenCalledWith(
    'Learner video progress save failed',
    expect.objectContaining({ code: '42501', lessonId: 'lesson-5', progress: 10 }),
  );
});

it('does not show the failure banner when a retry recovers the save', async () => {
  mocks.upsert
    .mockResolvedValueOnce({
      data: null,
      error: { code: '500', message: 'transient failure' },
    })
    .mockResolvedValue({ data: null, error: null });
  const { video } = renderLearnerPlayer();

  video.currentTime = 10;
  fireEvent.timeUpdate(video);

  await waitFor(() => expect(mocks.upsert).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(/Playback progress could not be saved/)).toBeNull();
});
