'use client';

import { useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import InteractiveVideoPlayer, {
  type InteractiveVideoPlayerProps,
} from '@/components/lms/InteractiveVideoPlayer';

type LessonVideoCompletionProps = InteractiveVideoPlayerProps & {
  /** The lesson is already recorded complete; never re-submit completion. */
  initiallyCompleted?: boolean;
};

/**
 * Wires the video player's completion signal to the canonical lesson
 * completion endpoint — the same POST LessonProgressClient's "Save &
 * continue" button makes, with every server gate (workbook, checkpoint,
 * competency, seat time) still enforced server-side.
 *
 * Until this wrapper existed, the lesson page rendered the player with no
 * onComplete at all: a learner could watch a lesson to 100% and nothing
 * ever asked the server to record completion, so lesson_progress stayed
 * completed=false at 99% (the watch-evidence rollup is deliberately capped
 * and never completes a lesson by itself).
 *
 * A gate refusal is shown persistently under the player — never swallowed —
 * and a later finish (the player fires again on ended) retries.
 */
export default function LessonVideoCompletion({
  initiallyCompleted = false,
  onComplete: learnerOnComplete,
  ...playerProps
}: LessonVideoCompletionProps) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const inFlight = useRef(false);
  const completed = useRef(initiallyCompleted);

  const attemptCompletion = useCallback(async () => {
    learnerOnComplete?.();
    const { courseId, lessonId, readOnly } = playerProps;
    if (readOnly || !courseId || !lessonId || completed.current || inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch(
        `/api/courses/${courseId}/lessons/${lessonId}/complete`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ timeSpentSeconds: 0 }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        completed?: boolean;
        lessonId?: string;
        message?: string;
        error?: string;
      };
      if (response.ok && data.completed === true && data.lessonId === lessonId) {
        completed.current = true;
        setBlocked(null);
        setNotice('Video finished — this lesson is now recorded complete.');
        router.refresh();
      } else {
        // A gate (workbook, checkpoint, sign-off, …) refused completion.
        // Say so, persistently, with the server's own reason; the learner
        // keeps the video evidence and can finish the remaining work.
        setBlocked(
          data.message ||
            data.error ||
            'This lesson is not recorded complete yet. Finish the remaining lesson work, then choose Save & continue.',
        );
      }
    } catch {
      setBlocked(
        'Your video progress is saved, but lesson completion could not be recorded. Check your connection, then choose Save & continue.',
      );
    } finally {
      inFlight.current = false;
    }
  }, [learnerOnComplete, playerProps]);

  return (
    <>
      <InteractiveVideoPlayer {...playerProps} onComplete={attemptCompletion} />
      {notice ? (
        <p role="status" className="mt-3 rounded-lg bg-emerald-700 px-4 py-3 font-semibold text-white">
          {notice}
        </p>
      ) : null}
      {blocked ? (
        <p role="alert" className="mt-3 rounded-lg bg-amber-400 px-4 py-3 font-semibold text-amber-950">
          {blocked}
        </p>
      ) : null}
    </>
  );
}
