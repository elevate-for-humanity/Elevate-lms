export const LESSON_SCENE_EVENT = 'efh:lesson-scene';

export function lessonVideoTargetId(lessonId: string) {
  return `lesson-video-${lessonId}`;
}

export function requestLessonScene(lessonId: string, seconds: number) {
  if (!lessonId || !Number.isFinite(seconds) || seconds < 0) return;
  window.dispatchEvent(new CustomEvent(LESSON_SCENE_EVENT, { detail: { lessonId, seconds } }));
}
