import InstructionalTimelineOverview from './InstructionalTimelineOverview';

/** Render the real navigation controls without mounting the learner's graded activities. */
export default function LessonSceneReview({ lessonId, timeline, hasVideo }: {
  lessonId: string;
  timeline: unknown;
  hasVideo: boolean;
}) {
  const scenes = (timeline as { scenes?: unknown } | null)?.scenes;
  if (!Array.isArray(scenes) || !scenes.length) return null;
  return (
    <section aria-label="Administrator scene navigation review" className="space-y-3">
      <h2 className="text-xl font-bold">Scene navigation review</h2>
      <p className="text-sm leading-6 text-slate-700">
        These are the same scene links shown in the learner lesson. This administrator view
        only opens playback; it does not submit activities, assessments, completion or hours.
      </p>
      {hasVideo ? (
        <InstructionalTimelineOverview timeline={timeline} lessonId={lessonId} readOnly />
      ) : (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
          This lesson has a scene outline but no attached scene video. Scene playback links
          are unavailable until the video is attached.
        </p>
      )}
    </section>
  );
}
