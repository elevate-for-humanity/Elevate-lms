import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import InstructionalTimelineOverview from '@/components/lms/InstructionalTimelineOverview';
import LessonSceneReview from '@/components/lms/LessonSceneReview';
import LearningWorkspace from '@/components/lms/LearningWorkspace';
import InteractiveVideoPlayer from '@/components/lms/InteractiveVideoPlayer';
import { LESSON_SCENE_EVENT, requestLessonScene } from '@/lib/lms/lesson-video-navigation';

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    throw new Error('Navigation must not change learner records');
  },
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const timeline = {
  scenes: [
    { id: 'one', purpose: 'introduction', startTime: 0, endTime: 30 },
    { id: 'two', purpose: 'example', startTime: 30, endTime: 60 },
  ],
};
function setup() {
  const view = render(
    <>
      <InstructionalTimelineOverview timeline={timeline} lessonId="lesson-one" />
      <InteractiveVideoPlayer
        lessonId="lesson-one"
        videoUrl="/lesson.mp4"
        title="Lesson one"
        readOnly
      />
      <InteractiveVideoPlayer
        lessonId="other-lesson"
        videoUrl="/other.mp4"
        title="Other lesson"
        readOnly
      />
    </>,
  );
  const videos = view.container.querySelectorAll('video');
  for (const video of videos) {
    Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
    Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  }
  return videos;
}
it('opens the matching player at the selected scene with real keyboard-accessible links', () => {
  const videos = setup();
  const link = screen.getByRole('link', { name: 'Open Scene 2 · example' });
  expect(link).toHaveAttribute('href', '#lesson-video-lesson-one');
  expect(document.getElementById('lesson-video-lesson-one')).toContainElement(videos[0]);
  fireEvent.click(link);
  expect(videos[0].currentTime).toBe(30);
  expect(videos[1].currentTime).toBe(0);
});
it('keeps required checkpoints blocking a scene jump', () => {
  const view = render(
    <InteractiveVideoPlayer
      lessonId="guarded"
      videoUrl="/lesson.mp4"
      title="Guarded"
      readOnly
      checkpoints={[{ type: 'reflection', timestamp: 10, prompt: 'Explain the first step' }]}
    />,
  );
  const video = view.container.querySelector('video')!;
  Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
  Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  act(() => requestLessonScene('guarded', 30));
  expect(video.currentTime).toBe(10);
});
it('waits for media metadata when a learner opens a scene before the film loads', () => {
  const videos = setup();
  Object.defineProperty(videos[0], 'readyState', { configurable: true, value: 0 });
  fireEvent.click(screen.getByRole('link', { name: 'Open Scene 2 · example' }));
  expect(videos[0].currentTime).toBe(0);
  fireEvent.loadedMetadata(videos[0]);
  expect(videos[0].currentTime).toBe(30);
});
it('ignores invalid scene requests and preserves modified native link clicks', () => {
  const videos = setup();
  window.dispatchEvent(
    new CustomEvent(LESSON_SCENE_EVENT, { detail: { lessonId: 'lesson-one', seconds: -1 } }),
  );
  window.dispatchEvent(
    new CustomEvent(LESSON_SCENE_EVENT, { detail: { lessonId: 'lesson-one', seconds: '30' } }),
  );
  fireEvent.click(screen.getByRole('link', { name: 'Open Scene 2 · example' }), { ctrlKey: true });
  expect(videos[0].currentTime).toBe(0);
});

it('reveals the video panel from Reading & workbook, including repeat scene clicks', () => {
  const view = render(
    <LearningWorkspace
      initialView="instructions"
      instructionLabel="Reading & workbook"
      previewLabel="Instructor video"
      instructions={<InstructionalTimelineOverview timeline={timeline} lessonId="panel-lesson" />}
      preview={
        <InteractiveVideoPlayer
          lessonId="panel-lesson"
          videoUrl="/lesson.mp4"
          title="Panel lesson"
          readOnly
        />
      }
    />,
  );
  const video = view.container.querySelector('video')!;
  Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
  Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  const link = screen.getByRole('link', { name: 'Open Scene 2 · example' });
  fireEvent.click(link);
  expect(screen.getByRole('button', { name: 'Instructor video' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(video.currentTime).toBe(30);
  fireEvent.click(screen.getByRole('button', { name: 'Reading & workbook' }));
  fireEvent.click(link);
  expect(screen.getByRole('button', { name: 'Instructor video' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

it('lets an administrator inspect the real scene links without saving learner records', () => {
  const requests = vi.spyOn(globalThis, 'fetch');
  const view = render(
    <LearningWorkspace initialView="instructions" instructionLabel="Reading & workbook" previewLabel="Instructor video"
      instructions={<>
        <textarea aria-label="Existing workbook answer" readOnly value="Existing learner work" />
        <LessonSceneReview lessonId="review-lesson" timeline={{ ...timeline, preventSeekPastRequiredEvents: true }} hasVideo />
      </>}
      preview={<InteractiveVideoPlayer lessonId="review-lesson" videoUrl="/lesson.mp4" title="Review lesson"
        readOnly adminReview checkpoints={[{ type: 'reflection', timestamp: 10, prompt: 'Required learner reflection' }]} />}
    />,
  );
  const video = view.container.querySelector('video')!;
  Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
  Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  const link = screen.getByRole('link', { name: 'Open Scene 2 · example' });
  expect(link).toHaveAttribute('href', '#lesson-video-review-lesson');
  expect(screen.getByText(/Administrator playback review only/)).toBeInTheDocument();
  fireEvent.click(link);
  fireEvent.timeUpdate(video);
  expect(screen.getByRole('button', { name: 'Instructor video' })).toHaveAttribute('aria-pressed', 'true');
  expect(video.currentTime).toBe(30);
  expect(screen.getByRole('textbox', { name: 'Existing workbook answer' })).toHaveValue('Existing learner work');
  expect(requests).not.toHaveBeenCalled();
});

it('does not create dead administrator playback links when only a scene outline exists', () => {
  render(<LessonSceneReview lessonId="without-video" timeline={timeline} hasVideo={false} />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('no attached scene video');
});
