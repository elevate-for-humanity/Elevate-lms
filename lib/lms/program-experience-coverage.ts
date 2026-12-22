import { scenarioEnvironment } from '@/lib/lms/immersive-lab.mjs';
import { parsePublicManufacturingSimulation } from '@/lib/lms/manufacturing-simulation';

/** Read-only authored-content inventory. Presence is never runtime acceptance. */
export type ExperienceLesson = {
  id: string;
  title: string;
  is_published: boolean | null;
  lesson_type?: string | null;
  content_json?: unknown;
};
export type ExperienceAssignment = {
  id: string;
  lesson_id?: string | null;
  title?: string | null;
  instructions?: string | null;
  description?: string | null;
};
export type ExperienceGap = {
  kind: 'content' | 'interaction' | 'assignment' | 'simulation' | 'verification';
  lessonId?: string;
  lessonTitle?: string;
  detail: string;
};
export type ProgramExperienceCoverage = {
  evidenceLevel: 'authored-content-only';
  runtimeVerification: 'required';
  publishedLessons: number;
  draftLessons: number;
  interactiveLessons: number;
  exerciseLessons: number;
  simulationLessons: number;
  sourceWired3DScenarioLessons: number;
  rubricLessons: number;
  meaningfulAssignments: number;
  emptyAssignments: number;
  linkedWorkbookSections: number;
  gaps: ExperienceGap[];
};

type ObjectValue = Record<string, unknown>;
const object = (value: unknown): ObjectValue | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ObjectValue)
    : null;
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const strings = (value: unknown) => Array.isArray(value) && value.some(text);
const instructions = (value: unknown) => text(value) || strings(value);
const rows = (value: unknown) =>
  Array.isArray(value) ? value.map(object).filter((row): row is ObjectValue => row !== null) : [];

function hasQuestion(value: unknown): boolean {
  const question = object(value);
  if (!question || !text(question.prompt ?? question.question)) return false;
  const options = question.options ?? question.choices;
  return (
    Array.isArray(options) &&
    options.length >= 2 &&
    options.every(
      (option) =>
        text(option) ||
        Boolean(object(option) && text(object(option)?.label ?? object(option)?.text)),
    )
  );
}
function hasExercise(value: unknown): boolean {
  const exercise = object(value);
  return Boolean(
    exercise &&
    instructions(exercise.instructions ?? exercise.prompt) &&
    (instructions(exercise.expectedArtifact) ||
      instructions(exercise.submissionRequirements) ||
      instructions(exercise.prompts) ||
      instructions(exercise.rubric)),
  );
}
function hasScenario(value: unknown): boolean {
  const scenario = object(value);
  return Boolean(
    scenario &&
    instructions(scenario.prompt ?? scenario.scenario ?? scenario.description) &&
    Array.isArray(scenario.options) &&
    scenario.options.length >= 2 &&
    scenario.options.every(
      (option) =>
        text(option) ||
        Boolean(object(option) && text(object(option)?.label ?? object(option)?.text)),
    ),
  );
}
function hasSimulation(value: unknown): boolean {
  const simulation = object(value);
  if (!simulation || !text(simulation.title)) return false;
  if (simulation.simulator === 'scenario-sim') {
    return (
      text(simulation.simId) &&
      text(simulation.setting) &&
      rows(simulation.steps).length > 0 &&
      rows(simulation.steps).every(
        (step) =>
          text(step.id) &&
          text(step.prompt) &&
          ((step.kind === 'decide' &&
            Array.isArray(step.options) &&
            step.options.length >= 2 &&
            step.options.every(text) &&
            Number.isInteger(step.correct) &&
            Number(step.correct) >= 0 &&
            Number(step.correct) < step.options.length) ||
            (step.kind === 'calculate' &&
              typeof step.answer === 'number' &&
              Number.isFinite(step.answer)) ||
            (step.kind === 'inspect' &&
              rows(step.items).length > 0 &&
              rows(step.items).every(
                (item) =>
                  text(item.label) && text(item.observation) && typeof item.defect === 'boolean',
              ))),
      )
    );
  }
  if (simulation.simulator === 'manifold-gauge-charging') {
    const readings = object(simulation.initialReadings);
    return (
      text(simulation.description) &&
      strings(simulation.instructions) &&
      ['R-410A', 'R-22'].includes(String(simulation.refrigerant)) &&
      ['TXV', 'piston'].includes(String(simulation.meteringDevice)) &&
      readings !== null &&
      ['suctionPressure', 'dischargePressure', 'suctionLineTemp', 'liquidLineTemp'].every(
        (key) => typeof readings[key] === 'number' && Number.isFinite(readings[key]),
      ) &&
      typeof simulation.correctChargeOz === 'number' &&
      Number.isFinite(simulation.correctChargeOz) &&
      typeof simulation.targetSubcooling === 'number' &&
      Number.isFinite(simulation.targetSubcooling)
    );
  }
  if (simulation.simulator === 'forklift-inspection-load') {
    const plate = object(simulation.dataPlate);
    return (
      strings(simulation.instructions) &&
      text(simulation.truck) &&
      plate !== null &&
      typeof plate.ratedCapacityLb === 'number' &&
      plate.ratedCapacityLb > 0 &&
      typeof plate.ratedLoadCenterIn === 'number' &&
      plate.ratedLoadCenterIn > 0 &&
      rows(simulation.inspectionItems).length > 0 &&
      rows(simulation.inspectionItems).every(
        (item) =>
          text(item.id) &&
          text(item.area) &&
          text(item.observation) &&
          typeof item.defect === 'boolean',
      ) &&
      rows(simulation.loadScenarios).length > 0
    );
  }
  // A registered name or a marker such as {threeD:true} alone is not evidence.
  return false;
}
function hasManufacturing(value: unknown): boolean {
  return Boolean(parsePublicManufacturingSimulation(value)?.gradingKeyId);
}

/** Published content only. A draft assignment cannot fill a published lesson's gap. */
export function evaluateProgramExperience(input: {
  lessons: ExperienceLesson[];
  assignments: ExperienceAssignment[];
  workbookSections?: Array<{ id: string; lesson_id: string | null }>;
}): ProgramExperienceCoverage {
  const published = input.lessons.filter((lesson) => lesson.is_published === true);
  const publishedIds = new Set(published.map((lesson) => lesson.id));
  const result: ProgramExperienceCoverage = {
    evidenceLevel: 'authored-content-only',
    runtimeVerification: 'required',
    publishedLessons: published.length,
    draftLessons: input.lessons.length - published.length,
    interactiveLessons: 0,
    exerciseLessons: 0,
    simulationLessons: 0,
    sourceWired3DScenarioLessons: 0,
    rubricLessons: 0,
    meaningfulAssignments: 0,
    emptyAssignments: 0,
    linkedWorkbookSections: (input.workbookSections ?? []).filter(
      (section) => section.lesson_id !== null && publishedIds.has(section.lesson_id),
    ).length,
    gaps: [],
  };
  if (!published.length)
    result.gaps.push({
      kind: 'content',
      detail:
        'No published lessons found on this course record; verify delivery and course identity.',
    });
  for (const lesson of published) {
    const experience = object(object(lesson.content_json)?.experience);
    const exercise = rows(experience?.exercises).some(hasExercise);
    const checks = rows(experience?.knowledgeChecks).some(hasQuestion);
    const scenario = hasScenario(experience?.scenario) || hasScenario(experience?.caseStudy);
    const simulation =
      hasSimulation(experience?.simulation) ||
      hasManufacturing(experience?.manufacturingSimulation);
    const task = object(experience?.practicalTask);
    const rubric =
      task &&
      instructions(task.instructions) &&
      (strings(task.rubric) ||
        rows(task.rubric).some((row) => text(row.criterion ?? row.description ?? row.label)));
    if (exercise) result.exerciseLessons++;
    if (simulation) result.simulationLessons++;
    const scenarioSpec = object(experience?.simulation);
    if (
      simulation &&
      scenarioSpec?.simulator === 'scenario-sim' &&
      typeof scenarioSpec.simId === 'string' &&
      scenarioEnvironment(scenarioSpec.simId)
    ) {
      result.sourceWired3DScenarioLessons++;
    }
    if (rubric) result.rubricLessons++;
    if (checks || exercise || scenario || simulation) result.interactiveLessons++;
    else if (
      !['exam', 'final_exam', 'quiz', 'checkpoint', 'review'].includes(lesson.lesson_type ?? '')
    ) {
      result.gaps.push({
        kind: 'interaction',
        lessonId: lesson.id,
        lessonTitle: lesson.title,
        detail:
          'No supported authored knowledge check, guided exercise, decision scenario, or simulation found in lesson experience.',
      });
    }
  }
  for (const assignment of input.assignments) {
    if (assignment.lesson_id && !publishedIds.has(assignment.lesson_id)) continue;
    if (text(assignment.title) && instructions(assignment.instructions ?? assignment.description))
      result.meaningfulAssignments++;
    else result.emptyAssignments++;
  }
  if (!result.meaningfulAssignments)
    result.gaps.push({
      kind: 'assignment',
      detail:
        'No assignment with a title and instructions found for this course or a published lesson.',
    });
  if (!result.simulationLessons)
    result.gaps.push({
      kind: 'simulation',
      detail:
        'No supported lesson simulation specification found. Workbook and specialized equipment labs require a separate source and runtime check.',
    });
  result.gaps.push({
    kind: 'verification',
    detail:
      'Verify program-relevant 3D tasks, keyboard/device fallback, feedback and grading, assignment submission, and save/reopen in an authenticated learner session. Authored content and linked workbooks do not prove these work.',
  });
  return result;
}
