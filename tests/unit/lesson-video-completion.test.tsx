import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
// Stub the player: the wrapper's contract is the onComplete wiring, not
// playback. The stub exposes a button that fires the completion signal
// exactly as the real player does at >=95% and on ended.
vi.mock('@/components/lms/InteractiveVideoPlayer', () => ({
  default: (props: { onComplete?: () => void }) => (
    <button type="button" onClick={() => props.onComplete?.()}>
      fire-video-complete
    </button>
  ),
}));
import LessonVideoCompletion from '@/components/lms/LessonVideoCompletion';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const props = {
  videoUrl: 'https://example.test/lesson.mp4',
  title: 'Lesson video',
  courseId: 'course-1',
  lessonId: 'lesson-1',
};

it('records lesson completion when the video finishes', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ completed: true, lessonId: 'lesson-1' }), { status: 200 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(<LessonVideoCompletion {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'fire-video-complete' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(fetchMock.mock.calls[0][0]).toBe('/api/courses/course-1/lessons/lesson-1/complete');
  expect(await screen.findByText(/recorded complete/)).toBeInTheDocument();
  expect(refresh).toHaveBeenCalled();
  // A second signal (e.g. the ended event after the 95% signal) must not
  // submit completion again.
  fireEvent.click(screen.getByRole('button', { name: 'fire-video-complete' }));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('shows a gate refusal persistently and retries on the next finish signal', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Finish the workbook activities first.' }), { status: 403 }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ completed: true, lessonId: 'lesson-1' }), { status: 200 }),
    );
  vi.stubGlobal('fetch', fetchMock);
  render(<LessonVideoCompletion {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'fire-video-complete' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Finish the workbook activities first.');
  expect(refresh).not.toHaveBeenCalled();
  // The refusal stays visible (not a transient toast) until a retry succeeds.
  fireEvent.click(screen.getByRole('button', { name: 'fire-video-complete' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(await screen.findByText(/recorded complete/)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('never submits completion for an already-completed or read-only lesson', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const done = render(<LessonVideoCompletion {...props} initiallyCompleted />);
  fireEvent.click(screen.getByRole('button', { name: 'fire-video-complete' }));
  done.unmount();
  render(<LessonVideoCompletion {...props} readOnly />);
  fireEvent.click(screen.getByRole('button', { name: 'fire-video-complete' }));
  expect(fetchMock).not.toHaveBeenCalled();
});
