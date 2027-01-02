import type { MediaStoryboard } from './media-director';

export interface InstructionalQualityInput {
  courseTitle: string;
  lessonTitle: string;
  lessonType?: string | null;
  evidenceType?: string | null;
  script: string;
  learningObjectives?: string[];
  instructor: { id: string; title: string; specialty: string };
  storyboard: MediaStoryboard;
}

export interface InstructionalQualityEvidence {
  wordCount: number;
  minimumWordCount: number;
  courseDomain: 'cosmetology' | 'barbering' | 'hvac_epa608' | 'general';
  demonstrationClaimed: boolean;
  demonstrationScenes: number;
  titleKeywordCoverage: number;
  sceneTypeCoverage: number;
  hasMentalModel: boolean;
  hasWorkedExample: boolean;
  hasMemoryRecap: boolean;
  hasKnowledgeCheck: boolean;
  hasSafetyScene: boolean;
  objectiveCoverage: number;
  sceneNarrationAlignment: number;
  instructionLeakageDetected: boolean;
  repeatedNarrationSegments: number;
  repeatedSceneDialogues: number;
}

const IGNORED_WORDS = new Set([
  'and',
  'the',
  'for',
  'with',
  'to',
  'of',
  'a',
  'an',
  'in',
  'on',
  'this',
  'that',
  'will',
  'your',
  'you',
]);

function words(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

function normalizedTeachingSegments(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+|\n+/)
    .map((segment) => words(segment).join(' '))
    .filter((segment) => segment.split(' ').length >= 6);
}

function duplicateCount(values: string[]): number {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.values()].reduce((total, count) => total + Math.max(0, count - 1), 0);
}

export function repeatedTeachingSegments(value: string): number {
  return duplicateCount(normalizedTeachingSegments(value));
}

/** The single definition of a worked example in narration, shared by this
 * render gate and the course builder's producer (source-teaching.ts) so the
 * two can never drift apart again. Narration works an example when it works
 * the taught procedure's own steps on a concrete case:
 * - a concrete value (a numeral, amount or percent from the source) carried
 *   in example language, or in the source's own conditional form — IF …
 *   THEN guidance that applies the taught rule, with its values, to a
 *   specific case; or
 * - a framed walk-through: a supposed case ("for example, suppose …")
 *   worked through the procedure's steps in sequence (First/Next/Then or
 *   Step one/two/three). Qualitative procedures carry no numeral to quote;
 *   the sequenced walk-through of the lesson's own steps is the worked
 *   example the owner's first-time-right rule (Dec 28, 2026) names.
 * Narration that does neither — a scene label, a topic summary, a generic
 * "consider applying this" — works nothing and fails. */
export function narrationWorksExample(dialogue: string): boolean {
  const text = dialogue ?? '';
  const hasConcreteValue = /(\d|\$|%|\bpercent\b)/i.test(text);
  const hasExampleLanguage =
    /for example|suppose|let's say|step (one|1|two|2)|first,|next,|then,|gives us|equals|total/i.test(
      text,
    );
  if (
    hasConcreteValue &&
    (hasExampleLanguage || /\bif\b[\s\S]*?\bthen\b/i.test(text))
  )
    return true;
  const framedCase = /for example|suppose|let's say/i.test(text);
  const sequenceSteps =
    (text.match(/\b(first|next|then|finally),/gi) ?? []).length +
    (text.match(/\bstep (one|1|two|2|three|3)\b/gi) ?? []).length;
  return framedCase && sequenceSteps >= 2;
}

function domain(courseTitle: string): InstructionalQualityEvidence['courseDomain'] {
  const title = courseTitle.toLowerCase();
  if (/cosmetolog|beauty/.test(title)) return 'cosmetology';
  if (/barber/.test(title)) return 'barbering';
  if (/hvac|epa 608|refriger/.test(title)) return 'hvac_epa608';
  return 'general';
}

function minimumWords(input: InstructionalQualityInput): number {
  const kind =
    `${input.lessonType ?? ''} ${input.evidenceType ?? ''} ${input.lessonTitle}`.toLowerCase();
  if (/checkpoint|quiz|exam|review/.test(kind)) return 120;
  if (/practical|lab|hands-on|procedure|demonstration/.test(kind)) return 220;
  return 180;
}

function keywordCoverage(title: string, script: string): number {
  const expected = [
    ...new Set(words(title).filter((word) => word.length > 2 && !IGNORED_WORDS.has(word))),
  ];
  if (!expected.length) return 1;
  const delivered = new Set(words(script));
  return expected.filter((word) => delivered.has(word)).length / expected.length;
}

// Objective command verbs describe the learner task, not its taught subject.
// Keep the same coverage threshold and all technical subject terms.
function objectivesCoverage(objectives: string[], script: string): number {
  if (!objectives.length) return 1;
  return (
    objectives.filter((objective) => keywordCoverage(objective.replace(/\b(?:explain|identify|differentiate|describe|apply)\b/gi, ''), script) >= 0.5).length /
    objectives.length
  );
}

function containsBarberTradeIdentity(script: string, instructor: string): boolean {
  // Indiana's licensing agency legitimately includes "Cosmetology and Barbering"
  // in its name. Exclude that regulator reference while continuing to reject an
  // actual barber instructor, barbering credential, or barber-trade narration.
  const narrationWithoutAgencyNames = script
    .replace(/\bindiana state board of cosmetology and barbering\b/gi, '')
    .replace(/\bstate board of cosmetology and barbering\b/gi, '');
  const barberIdentity =
    /\b(?:master |licensed |student |apprentice )?barber(?:ing)?(?: instructor| educator| specialist| license| credential| apprenticeship| program| trade| career| services?)?\b/i;
  return barberIdentity.test(instructor) || barberIdentity.test(narrationWithoutAgencyNames);
}

function sceneAlignment(storyboard: MediaStoryboard): number {
  if (!storyboard.scenes.length) return 0;
  const aligned = storyboard.scenes.filter((scene) => {
    const visualTerms = [
      ...new Set(
        words(`${scene.action} ${scene.requiredVisualEvidence ?? ''}`).filter(
          (word) => word.length > 3 && !IGNORED_WORDS.has(word),
        ),
      ),
    ];
    if (!visualTerms.length) return false;
    const narration = new Set(words(scene.dialogue ?? ''));
    return visualTerms.filter((word) => narration.has(word)).length / visualTerms.length >= 0.3;
  }).length;
  return aligned / storyboard.scenes.length;
}

export function instructionalQualityFailures(input: InstructionalQualityInput): {
  evidence: InstructionalQualityEvidence;
  failures: string[];
} {
  const failures: string[] = [];
  const scriptWords = words(input.script);
  const courseDomain = domain(input.courseTitle);
  const minimumWordCount = minimumWords(input);
  const combinedInstructor =
    `${input.instructor.id} ${input.instructor.title} ${input.instructor.specialty}`.toLowerCase();
  // A competency phrase such as "demonstrate mastery" is not a promise that
  // the learner will see a visual procedure. Require an explicit viewing cue
  // or a first-person demonstration promise before enforcing sourced/close-up
  // visual evidence.
  const demonstrationClaimed =
    /\b(watch|observe|you (?:can|will) see|here (?:is|you see)|(?:i|we) (?:will|'ll) demonstrate|this demonstration|shown? (?:here|on screen))\b/i.test(
      input.script,
    );
  const demonstrationScenes = input.storyboard.scenes.filter(
    (scene) =>
      Boolean(scene.requiredVisualEvidence) &&
      (/close-up|extreme-close-up/.test(scene.shotSize) ||
        Boolean(scene.referenceImageUrl || scene.sourceVideoUrl)),
  ).length;
  const titleKeywordCoverage = keywordCoverage(input.lessonTitle, input.script);
  const sceneTypes = new Set<string>(
    input.storyboard.scenes.flatMap((scene) => (scene.sceneType ? [scene.sceneType] : [])),
  );
  const requiredTypes = [
    'mental_model',
    'system_diagram',
    'worked_example',
    'memory_recap',
    'knowledge_check',
  ];
  const sceneTypeCoverage =
    requiredTypes.filter((type) => sceneTypes.has(type)).length / requiredTypes.length;
  const hasMentalModel = sceneTypes.has('mental_model');
  const hasWorkedExample = sceneTypes.has('worked_example') || sceneTypes.has('field_scenario');
  const hasMemoryRecap = sceneTypes.has('memory_recap');
  const hasKnowledgeCheck = sceneTypes.has('knowledge_check');
  const hasSafetyScene =
    sceneTypes.has('safety_warning') ||
    input.storyboard.scenes.some((scene) => scene.procedurePhase === 'safety');
  const learningObjectives = (input.learningObjectives ?? []).filter(
    (value) => value.trim().length > 0,
  );
  const objectiveCoverage = objectivesCoverage(learningObjectives, input.script);
  const sceneNarrationAlignment = sceneAlignment(input.storyboard);
  const repeatedNarrationSegments = repeatedTeachingSegments(input.script);
  const repeatedSceneDialogues = duplicateCount(
    input.storyboard.scenes.flatMap((scene) =>
      scene.dialogue ? normalizedTeachingSegments(scene.dialogue) : [],
    ),
  );
  // Inspect both the canonical script and the exact scene dialogue that will be
  // sent to production TTS. Legacy timeline/LMS control tokens are a hard
  // failure even when ordinary prose around them would otherwise pass.
  const narrationSurface = [
    input.script,
    ...input.storyboard.scenes.map((scene) => scene.dialogue ?? ''),
  ].join('\n');
  const instructionLeakageDetected =
    /\b(the narration should|the script should|apply this to .{0,160} by identifying|end with the action the learner|as an ai|return (?:valid )?json|prompt engineering|knowledge-check-\d+|repository_blueprint|course_lessons|readingGuide\.summary|learning_objectives|preAssessment|video_url|knowledgeChecks|practicalTask|quiz_questions|pre_assessment|review_exam|original_capture|licensed_demonstration|animated-text|technical-diagram|equipment-image|screen-demonstration|instructor objective|instructor and lesson roadmap|approved lesson source|three sourced teaching points|labeled sequence diagram|decision and evidence checklist)\b/i.test(
      narrationSurface,
    );
  const lessonKind =
    `${input.lessonType ?? ''} ${input.evidenceType ?? ''} ${input.lessonTitle}`.toLowerCase();
  const isAssessment = /\b(checkpoint|quiz|exam|assessment|review)\b/.test(lessonKind);
  // Keep the practical safety contract tied to the lesson identity, not incidental
  // words in learner narration. Theory lessons can legitimately mention a
  // practical exam or styling products without becoming hands-on procedures.
  const practicalBeautyLesson =
    !isAssessment &&
    (courseDomain === 'cosmetology' || courseDomain === 'barbering') &&
    /\b(cut|cutting|clipper|shear|razor|shav|fade|styling|updo|blow[- ]?dry|thermal|curling|flat iron|color(?:ing)?|chemical|relax|perm|sanit|disinfect|drape|facial|manicur|pedicur|nail|shampoo|scalp massage|scalp treatment|wax|thread|braid|twist|procedure|practical|hands-on)\b/i.test(
      lessonKind,
    );

  if (scriptWords.length < minimumWordCount) {
    failures.push(
      `instruction is too short (${scriptWords.length} words; minimum ${minimumWordCount})`,
    );
  }
  if (titleKeywordCoverage < 0.5) {
    failures.push(
      `narration does not sufficiently cover the lesson title (${Math.round(titleKeywordCoverage * 100)}%)`,
    );
  }
  if (instructionLeakageDetected)
    failures.push('narration contains internal generation instructions or authoring metadata');
  if (repeatedNarrationSegments > 0)
    failures.push(`narration repeats ${repeatedNarrationSegments} substantial teaching segment(s)`);
  if (repeatedSceneDialogues > 0)
    failures.push(`storyboard repeats ${repeatedSceneDialogues} substantial scene dialogue segment(s)`);
  if (objectiveCoverage < 1) {
    failures.push(
      `narration covers only ${Math.round(objectiveCoverage * 100)}% of stated learning objectives`,
    );
  }
  if (sceneNarrationAlignment < 0.75) {
    failures.push(
      `only ${Math.round(sceneNarrationAlignment * 100)}% of scenes visually align with their narration`,
    );
  }
  if (
    courseDomain === 'cosmetology' &&
    containsBarberTradeIdentity(input.script, combinedInstructor)
  ) {
    failures.push('cosmetology lesson contains a barbering instructor or trade identity');
  }
  if (courseDomain === 'barbering' && /cosmetology education specialist/.test(combinedInstructor)) {
    failures.push('barbering lesson contains a cosmetology instructor identity');
  }
  if (demonstrationClaimed && demonstrationScenes < 1) {
    failures.push(
      'narration claims a visual demonstration but no close-up or sourced demonstration scene exists',
    );
  }
  if (
    /remember, practice makes perfect[\s\S]*take notes[\s\S]*let'?s get started/i.test(input.script)
  ) {
    failures.push(
      'generic lesson-template narration must be replaced with topic-specific instruction',
    );
  }
  // Every instructional lesson must do more than read definitions over slides.
  // It must model application, reinforce the key idea, and ask the learner to
  // use it. Assessments have their own contract and are intentionally exempt.
  if (!isAssessment) {
    if (!hasWorkedExample)
      failures.push('instruction must include a worked example or field scenario');
    if (!hasMemoryRecap) failures.push('instruction must include a memory recap');
    if (!hasKnowledgeCheck)
      failures.push('instruction must include an application-based knowledge check');
  }
  // Content checks: a scene-type label is not teaching. Verify the teaching
  // in the dialogue itself, so a read-aloud script cannot pass by positional
  // labeling. Scenes without dialogue keep the label-only behavior above —
  // other render paths do not always carry narration per scene.
  const scenesWithDialogue = input.storyboard.scenes.filter(
    (scene) => typeof scene.dialogue === 'string' && scene.dialogue.trim().length > 0,
  );
  const workedExampleContentFails = scenesWithDialogue.some((scene) => {
    if (scene.sceneType !== 'worked_example' && scene.sceneType !== 'field_scenario')
      return false;
    return !narrationWorksExample(scene.dialogue ?? '');
  });
  if (workedExampleContentFails)
    failures.push('worked example scene does not actually work an example in its narration');
  const knowledgeCheckContentFails = scenesWithDialogue.some((scene) => {
    if (scene.sceneType !== 'knowledge_check') return false;
    const dialogue = scene.dialogue ?? '';
    const asksQuestion =
      dialogue.includes('?') ||
      /(^|[.!]\s*)(what|why|how|which|when|where|who|can you|do you|would you|should you)\b/i.test(
        dialogue.trim(),
      );
    return !asksQuestion;
  });
  if (knowledgeCheckContentFails)
    failures.push('knowledge check scene does not ask the learner a question in its narration');
  const guidedPracticeContentFails = scenesWithDialogue.some((scene) => {
    if (scene.sceneType !== 'guided_practice') return false;
    return !/step|your turn|try|follow along|work through/i.test(scene.dialogue ?? '');
  });
  if (guidedPracticeContentFails)
    failures.push('guided practice scene does not walk the learner through the steps');
  if (practicalBeautyLesson && demonstrationScenes < 1) {
    failures.push(
      'practical beauty instruction must include a sourced close-up demonstration scene',
    );
  }
  if (practicalBeautyLesson && !hasSafetyScene) {
    failures.push(
      'practical beauty instruction must include an explicit safety or sanitation scene',
    );
  }
  if (courseDomain === 'hvac_epa608') {
    if (!hasMentalModel)
      failures.push('HVAC instruction must include a memorable mental-model scene');
    if (!sceneTypes.has('system_diagram'))
      failures.push('HVAC instruction must include an exact system-diagram scene');
    if (!hasWorkedExample)
      failures.push('HVAC instruction must include a worked example or field scenario');
    if (!hasMemoryRecap) failures.push('HVAC instruction must include a memory recap');
    if (!hasKnowledgeCheck)
      failures.push('HVAC instruction must include an application-based knowledge check');
    const safetyRelevant =
      /recover|refrigerant|electrical|voltage|pressure|cylinder|service|procedure/i.test(
        `${input.lessonTitle} ${input.script}`,
      );
    if (safetyRelevant && !hasSafetyScene)
      failures.push(
        'safety-sensitive HVAC instruction must include an explicit safety-warning scene',
      );
  }

  return {
    evidence: {
      wordCount: scriptWords.length,
      minimumWordCount,
      courseDomain,
      demonstrationClaimed,
      demonstrationScenes,
      titleKeywordCoverage,
      sceneTypeCoverage,
      hasMentalModel,
      hasWorkedExample,
      hasMemoryRecap,
      hasKnowledgeCheck,
      hasSafetyScene,
      objectiveCoverage,
      sceneNarrationAlignment,
      instructionLeakageDetected,
      repeatedNarrationSegments,
      repeatedSceneDialogues,
    },
    failures,
  };
}

export function enforceInstructionalQuality(
  input: InstructionalQualityInput,
): InstructionalQualityEvidence {
  const result = instructionalQualityFailures(input);
  if (result.failures.length) {
    throw new Error(`Instructional quality gate failed: ${result.failures.join('; ')}`);
  }
  return result.evidence;
}
