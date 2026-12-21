/**
 * Source-bound teaching-script assembler.
 *
 * When AI scene generation is unavailable, the video worker used to chop the
 * lesson's raw body text into sentence groups — a verbatim read-aloud. This
 * assembler instead builds a narration script with a teaching shape
 * (introduce → explain → work an example → guided walkthrough → check →
 * recap) using ONLY the lesson's own authored parts. It invents no subject
 * content: every substantive sentence comes from the provided parts, and the
 * only added text is short connective teaching language (introductions,
 * step numbering, and handoffs).
 */

export interface TeachingScriptParts {
  title: string;
  objectives?: string[];
  explanationSections?: Array<{ heading: string; body: string }>;
  workedExample?: string;
  guidedSteps?: string[];
  knowledgeChecks?: Array<{ question: string }>;
  keyTakeaways?: string[];
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function asSentence(value: string): string {
  const text = clean(value);
  if (!text) return '';
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function nonEmpty(values: string[] | undefined): string[] {
  return (values ?? []).map(clean).filter(Boolean);
}

export type TeachingSceneKind =
  | 'introduction'
  | 'explanation'
  | 'worked-example'
  | 'guided-walkthrough'
  | 'knowledge-check'
  | 'recap';

/**
 * One scene of the teaching sequence. `narration` is the teaching dialogue
 * for the scene — exactly the corresponding segment of buildTeachingScript,
 * which is assembled from these scenes, so the flat video script and the
 * per-scene deck can never drift apart.
 */
export interface TeachingScene {
  kind: TeachingSceneKind;
  title: string;
  narration: string;
  /** Alias of narration: the dialogue spoken for this scene. */
  dialogue: string;
}

function scene(kind: TeachingSceneKind, title: string, segments: string[]): TeachingScene {
  const narration = segments.join(' ').replace(/\s+/g, ' ').trim();
  return { kind, title, narration, dialogue: narration };
}

export function buildTeachingScenes(parts: TeachingScriptParts): TeachingScene[] {
  const scenes: TeachingScene[] = [];
  const title = clean(parts.title);

  const introSegments: string[] = [];
  if (title) introSegments.push(`Today's lesson is ${title}.`);
  const objectives = nonEmpty(parts.objectives);
  if (objectives.length) {
    introSegments.push('By the end of this lesson, you will be able to do the following.');
    for (const objective of objectives) introSegments.push(asSentence(objective));
  }
  if (introSegments.length) scenes.push(scene('introduction', title || 'Introduction', introSegments));

  const sections = (parts.explanationSections ?? [])
    .map((section) => ({ heading: clean(section.heading), body: clean(section.body) }))
    .filter((section) => section.heading || section.body);
  for (const section of sections) {
    const segments: string[] = [];
    if (section.heading) segments.push(asSentence(section.heading));
    if (section.body) segments.push(asSentence(section.body));
    scenes.push(scene('explanation', section.heading || title || 'Explanation', segments));
  }

  const workedExample = clean(parts.workedExample);
  if (workedExample) {
    scenes.push(
      scene('worked-example', 'Worked example', [
        "Now let's work through an example together.",
        asSentence(workedExample),
      ]),
    );
  }

  const guidedSteps = nonEmpty(parts.guidedSteps);
  if (guidedSteps.length) {
    const segments = ["Now let's practice together, step by step. Follow along with me."];
    guidedSteps.forEach((step, index) => {
      segments.push(`Step ${index + 1}: ${asSentence(step)}`);
    });
    segments.push('Now you try step one on your own, then work through the remaining steps.');
    scenes.push(scene('guided-walkthrough', 'Guided walkthrough', segments));
  }

  const questions = (parts.knowledgeChecks ?? []).map((check) => clean(check.question)).filter(Boolean);
  if (questions.length) {
    scenes.push(
      scene('knowledge-check', 'Check your understanding', [
        "Let's check your understanding.",
        ...questions.map(asSentence),
      ]),
    );
  }

  const takeaways = nonEmpty(parts.keyTakeaways);
  if (takeaways.length) {
    scenes.push(
      scene('recap', 'Recap', ["Let's recap the key points.", ...takeaways.map(asSentence)]),
    );
  }

  return scenes;
}

export function buildTeachingScript(parts: TeachingScriptParts): string {
  return buildTeachingScenes(parts)
    .map((teachingScene) => teachingScene.narration)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * True when the parts can yield a complete teaching deck: an actually-worked
 * example AND a guided walkthrough. Lessons missing either must fall back to
 * their existing slides — the deck never invents an example or activity.
 */
export function hasTeachingDeckParts(parts: TeachingScriptParts): boolean {
  return Boolean(clean(parts.workedExample) && nonEmpty(parts.guidedSteps).length > 0);
}

// ── Extraction from a lesson's content_json.experience shape ────────────────

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return value.trim() ? [value] : [];
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => stringList(item));
}

type LessonLike =
  | {
      title?: unknown;
      lessonTitle?: unknown;
      learningObjectives?: unknown;
      learning_objectives?: unknown;
      objectives?: unknown;
    }
  | string
  | null
  | undefined;

/**
 * Extract TeachingScriptParts from a lesson's `content_json.experience`
 * object (or the full content_json carrying an `experience` key), mirroring
 * how process-video-job.ts reads experience fields for
 * persistedInstructionalScript: readingGuide.sections / keyTakeaways,
 * exercises, practicalTask, and knowledgeChecks.
 */
export function teachingScriptPartsFromExperience(
  experienceInput: unknown,
  lesson?: LessonLike,
): TeachingScriptParts {
  const container = record(experienceInput);
  const experience =
    container.readingGuide || container.exercises || container.knowledgeChecks || container.practicalTask
      ? container
      : record(container.experience);

  const lessonRecord = record(lesson);
  const title =
    clean(typeof lesson === 'string' ? lesson : lessonRecord.title) ||
    clean(lessonRecord.lessonTitle);
  const objectives = stringList(
    lessonRecord.learningObjectives ?? lessonRecord.learning_objectives ?? lessonRecord.objectives,
  );

  const readingGuide = record(experience.readingGuide);
  const explanationSections = (Array.isArray(readingGuide.sections) ? readingGuide.sections : [])
    .map((section) => {
      const row = record(section);
      return { heading: clean(row.heading), body: clean(row.body) };
    })
    .filter((section) => section.heading || section.body);
  const keyTakeaways = stringList(readingGuide.keyTakeaways);

  const exercises = Array.isArray(experience.exercises) ? experience.exercises : [];
  const workedExamples: string[] = [];
  const guidedSteps: string[] = [];
  for (const exercise of exercises) {
    const row = record(exercise);
    const example = clean(row.workedExample) || clean(row.worked_example) || clean(row.example);
    if (example) workedExamples.push(example);
    guidedSteps.push(...stringList(row.instructions), ...stringList(row.steps));
  }

  const practicalTask = record(experience.practicalTask);
  guidedSteps.push(
    ...stringList(practicalTask.instructions),
    ...stringList(practicalTask.steps),
  );

  const knowledgeChecks = (Array.isArray(experience.knowledgeChecks)
    ? experience.knowledgeChecks
    : []
  )
    .map((check) => {
      const row = record(check);
      return { question: clean(row.question) || clean(row.prompt) };
    })
    .filter((check) => check.question);

  return {
    title,
    ...(objectives.length ? { objectives } : {}),
    ...(explanationSections.length ? { explanationSections } : {}),
    ...(workedExamples.length ? { workedExample: workedExamples.join(' ') } : {}),
    ...(guidedSteps.length ? { guidedSteps } : {}),
    ...(knowledgeChecks.length ? { knowledgeChecks } : {}),
    ...(keyTakeaways.length ? { keyTakeaways } : {}),
  };
}

/** True when the parts carry substantive teaching content beyond a title. */
export function hasTeachingScriptParts(parts: TeachingScriptParts): boolean {
  return Boolean(
    (parts.explanationSections?.length ?? 0) > 0 ||
      clean(parts.workedExample) ||
      (parts.guidedSteps?.length ?? 0) > 0 ||
      (parts.knowledgeChecks?.length ?? 0) > 0 ||
      (parts.keyTakeaways?.length ?? 0) > 0,
  );
}
