const ACTIVITIES = ['video', 'reading', 'flashcards', 'lab', 'scenario', 'practice', 'checkpoint', 'notes', 'resources', 'ask'] as const;
export type RequestedLessonActivity = typeof ACTIVITIES[number];

export function requestedLessonActivity(value: unknown): RequestedLessonActivity | undefined {
  return typeof value === 'string' && (ACTIVITIES as readonly string[]).includes(value)
    ? value as RequestedLessonActivity : undefined;
}

export function lessonActivityView(activity: RequestedLessonActivity | undefined): 'preview' | 'instructions' | undefined {
  return activity ? activity === 'video' ? 'preview' : 'instructions' : undefined;
}
