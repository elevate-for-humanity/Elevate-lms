import 'server-only';

import {
  HVAC_SIMULATION_MAX_ACTIONS,
  HVAC_SIMULATION_PASSING_SCORE,
} from '@/lib/lms/hvac-course-simulations';
import type {
  Hvac3dAction,
  Hvac3dScenePart,
  Hvac3dSceneRef,
  Hvac3dTaskKind,
  Hvac3dTaskPrompt,
  Hvac3dTaskView,
} from '@/lib/lms/hvac-3d-task-types';
import type {
  HvacSimulationFeedback,
  HvacSimulationReading,
} from '@/lib/lms/hvac-simulation-types';
import { HVAC_3D_TASK_EXAMPLES } from '@/lib/lms/hvac-3d-task-examples';

/**
 * Tier-2 (fully interactive 3D) task engine — the server half of the
 * framework. It mirrors the 2D stage engine in hvac-course-simulations.ts:
 * definitions carry the answer keys, the client only ever receives the
 * stripped view from buildHvac3dTaskView, attempts are replayed from the
 * saved action log, and scoring is identical — 100 minus 10 per mistake,
 * pass at HVAC_SIMULATION_PASSING_SCORE (80).
 *
 * A definition is an ordered list of tasks performed on a named-part scene:
 * - identify-part:   interact with the correct part.
 * - attach-tool:     attach the correct tool to the correct part.
 * - set-part-state:  set the target part to the correct state value.
 * - read-value:      report the current value of a model reading, within
 *                    the task's tolerance, after the scene state makes
 *                    that reading available.
 * A wrong target costs one mistake and returns the task's per-error
 * feedback; touching a part the task flags as a safety hazard returns the
 * safety feedback instead. Invalid actions (unknown task, wrong action
 * kind for the current task, malformed fields) throw Hvac3dActionError,
 * matching the 2D engine's contract with the API route.
 */

export const HVAC_3D_TASK_VERSION = 'v1';

export type Hvac3dTaskFeedback = {
  correct: string;
  incorrect: string;
  /** Used when the learner touches a part listed in the task's safetyPartIds. */
  safety?: string;
};

type Hvac3dTaskBase = {
  id: string;
  title: string;
  prompt: string;
  feedback: Hvac3dTaskFeedback;
  /** Parts that turn a wrong interaction into a safety mistake. */
  safetyPartIds?: string[];
};

export type Hvac3dIdentifyPartTask = Hvac3dTaskBase & {
  kind: 'identify-part';
  partId: string;
};

export type Hvac3dAttachToolTask = Hvac3dTaskBase & {
  kind: 'attach-tool';
  toolId: string;
  partId: string;
  tools: Array<{ id: string; label: string }>;
};

export type Hvac3dSetPartStateTask = Hvac3dTaskBase & {
  kind: 'set-part-state';
  partId: string;
  value: string | number;
  options: Array<{ value: string | number; label: string; safety?: boolean }>;
};

export type Hvac3dReadValueTask = Hvac3dTaskBase & {
  kind: 'read-value';
  readingId: string;
  /** Full credit within ±tolerancePct of the model value. Default 10. */
  tolerancePct?: number;
};

export type Hvac3dTask =
  | Hvac3dIdentifyPartTask
  | Hvac3dAttachToolTask
  | Hvac3dSetPartStateTask
  | Hvac3dReadValueTask;

export type Hvac3dTaskState = {
  taskIndex: number;
  partStates: Record<string, string | number>;
  attachments: Record<string, string>;
  identifiedPartIds: string[];
  mistakes: number;
  actionsProcessed: number;
  feedback: HvacSimulationFeedback | null;
};

/** What the readings model may observe. Readings are computed, never stored. */
export type Hvac3dModelState = Pick<
  Hvac3dTaskState,
  'partStates' | 'attachments' | 'identifiedPartIds'
>;

export type Hvac3dTaskDefinition = {
  id: string;
  version: string;
  lessonId: string;
  chapter: number;
  title: string;
  scenario: string;
  objective: string;
  scene: Hvac3dSceneRef;
  initialPartStates: Record<string, string | number>;
  tasks: Hvac3dTask[];
  /** The scene's system model: readings derived from the current scene state. */
  readings: (state: Hvac3dModelState) => HvacSimulationReading[];
  sources: Array<{ label: string; url: string }>;
};

export class Hvac3dActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Hvac3dActionError';
  }
}

const ACTION_KEYS: Record<Hvac3dAction['type'], string[]> = {
  'interact-part': ['type', 'taskId', 'partId'],
  'attach-tool': ['type', 'taskId', 'toolId', 'partId'],
  'set-part-state': ['type', 'taskId', 'partId', 'value'],
  'submit-reading': ['type', 'taskId', 'value'],
};

function validateActionKeys(action: Hvac3dAction) {
  if (!action || typeof action !== 'object' || Array.isArray(action))
    throw new Hvac3dActionError('Invalid 3D task action');
  const expected = ACTION_KEYS[action.type];
  const actual = Object.keys(action);
  if (
    !expected ||
    actual.length !== expected.length ||
    actual.some((key) => !expected.includes(key))
  )
    throw new Hvac3dActionError('Unexpected 3D task action fields');
  if (typeof action.taskId !== 'string' || !action.taskId)
    throw new Hvac3dActionError('A task id is required');
}

function initialState(definition: Hvac3dTaskDefinition): Hvac3dTaskState {
  return {
    taskIndex: 0,
    partStates: { ...definition.initialPartStates },
    attachments: {},
    identifiedPartIds: [],
    mistakes: 0,
    actionsProcessed: 0,
    feedback: null,
  };
}

function mistake(
  state: Hvac3dTaskState,
  task: Hvac3dTask,
  safety: boolean,
  fallback?: string,
): Hvac3dTaskState {
  return {
    ...state,
    mistakes: state.mistakes + 1,
    feedback: {
      kind: safety ? 'safety' : 'retry',
      message: safety ? (task.feedback.safety ?? task.feedback.incorrect) : (fallback ?? task.feedback.incorrect),
    },
  };
}

function succeed(
  state: Hvac3dTaskState,
  task: Hvac3dTask,
  patch: Partial<Hvac3dTaskState>,
): Hvac3dTaskState {
  return {
    ...state,
    ...patch,
    taskIndex: state.taskIndex + 1,
    feedback: { kind: 'success', message: task.feedback.correct },
  };
}

export function applyHvac3dAction(
  definition: Hvac3dTaskDefinition,
  state: Hvac3dTaskState,
  action: Hvac3dAction,
): Hvac3dTaskState {
  validateActionKeys(action);
  if (state.actionsProcessed >= HVAC_SIMULATION_MAX_ACTIONS)
    throw new Hvac3dActionError(
      'This attempt reached its action limit. Start a new practice attempt.',
    );
  const task = definition.tasks[state.taskIndex];
  if (!task)
    throw new Hvac3dActionError(
      'This attempt is finished. Start a new practice attempt to continue.',
    );
  if (action.taskId !== task.id)
    throw new Hvac3dActionError('This action is not the current 3D task');
  const next: Hvac3dTaskState = {
    ...state,
    partStates: { ...state.partStates },
    attachments: { ...state.attachments },
    identifiedPartIds: [...state.identifiedPartIds],
    actionsProcessed: state.actionsProcessed + 1,
  };
  const safetyTouch = (partId: string) => (task.safetyPartIds ?? []).includes(partId);

  switch (task.kind) {
    case 'identify-part': {
      if (action.type !== 'interact-part')
        throw new Hvac3dActionError('Identify the part by interacting with it in the scene');
      if (action.partId !== task.partId)
        return mistake(next, task, safetyTouch(action.partId));
      if (!next.identifiedPartIds.includes(task.partId)) next.identifiedPartIds.push(task.partId);
      return succeed(next, task, {});
    }
    case 'attach-tool': {
      if (action.type !== 'attach-tool')
        throw new Hvac3dActionError('Attach a tool to a part in the scene');
      if (action.partId !== task.partId)
        return mistake(next, task, safetyTouch(action.partId));
      if (action.toolId !== task.toolId) return mistake(next, task, false);
      next.attachments[task.partId] = task.toolId;
      return succeed(next, task, {});
    }
    case 'set-part-state': {
      if (action.type !== 'set-part-state')
        throw new Hvac3dActionError('Set the part state in the scene');
      if (action.partId !== task.partId) return mistake(next, task, safetyTouch(action.partId));
      const option = task.options.find((item) => item.value === action.value);
      if (!option) throw new Hvac3dActionError('Unknown state for this part');
      // The scene reflects what the learner actually set, right or wrong —
      // the same way the 2D engine applies a control before judging it.
      next.partStates[task.partId] = action.value;
      if (action.value !== task.value) return mistake(next, task, option.safety === true);
      return succeed(next, task, {});
    }
    case 'read-value': {
      if (action.type !== 'submit-reading')
        throw new Hvac3dActionError('Report the reading shown by the scene model');
      if (typeof action.value !== 'number' || !Number.isFinite(action.value))
        throw new Hvac3dActionError('A finite numeric reading is required');
      const reading = definition
        .readings(next)
        .find((item) => item.id === task.readingId);
      if (!reading || typeof reading.value !== 'number')
        throw new Hvac3dActionError(
          'This reading is not available yet. Complete the earlier tasks so the model can produce it.',
        );
      const tolerance = Math.abs(reading.value) * ((task.tolerancePct ?? 10) / 100);
      if (Math.abs(action.value - reading.value) > tolerance) return mistake(next, task, false);
      return succeed(next, task, {});
    }
    default:
      throw new Hvac3dActionError('Unknown 3D task kind');
  }
}

export function replayHvac3dActions(
  definition: Hvac3dTaskDefinition,
  actions: Hvac3dAction[],
): Hvac3dTaskState {
  if (!Array.isArray(actions) || actions.length > HVAC_SIMULATION_MAX_ACTIONS)
    throw new Hvac3dActionError('Invalid or excessive 3D task history');
  return actions.reduce(
    (state, action) => applyHvac3dAction(definition, state, action),
    initialState(definition),
  );
}

function taskPrompt(
  definition: Hvac3dTaskDefinition,
  task: Hvac3dTask,
  state: Hvac3dTaskState,
): Hvac3dTaskPrompt {
  const base = { id: task.id, kind: task.kind, title: task.title, prompt: task.prompt };
  switch (task.kind) {
    case 'attach-tool':
      return { ...base, toolOptions: task.tools.map((tool) => ({ ...tool })) };
    case 'set-part-state':
      return {
        ...base,
        stateOptions: task.options.map(({ value, label }) => ({ value, label })),
      };
    case 'read-value': {
      const reading = definition.readings(state).find((item) => item.id === task.readingId);
      return {
        ...base,
        readingId: task.readingId,
        readingLabel: reading?.label ?? task.readingId,
        ...(reading?.unit ? { readingUnit: reading.unit } : {}),
      };
    }
    default:
      return base;
  }
}

export function buildHvac3dTaskView(
  definition: Hvac3dTaskDefinition,
  state: Hvac3dTaskState,
): Hvac3dTaskView {
  const task = definition.tasks[state.taskIndex];
  const finished = state.taskIndex === definition.tasks.length;
  const score = finished ? Math.max(0, 100 - state.mistakes * 10) : null;
  return {
    id: definition.id,
    version: definition.version,
    lessonId: definition.lessonId,
    chapter: definition.chapter,
    title: definition.title,
    scenario: definition.scenario,
    objective: definition.objective,
    scene: {
      id: definition.scene.id,
      label: definition.scene.label,
      parts: definition.scene.parts.map((part) => ({ ...part })),
    },
    task: task ? taskPrompt(definition, task, state) : null,
    taskNumber: Math.min(state.taskIndex + 1, definition.tasks.length),
    taskCount: definition.tasks.length,
    partStates: { ...state.partStates },
    attachments: { ...state.attachments },
    identifiedPartIds: [...state.identifiedPartIds],
    readings: definition.readings(state),
    finished,
    passed: finished && score !== null && score >= HVAC_SIMULATION_PASSING_SCORE,
    score,
    feedback: state.feedback ? { ...state.feedback } : null,
    sources: definition.sources.map((source) => ({ ...source })),
  };
}

/**
 * Authoring-time validation for Tier-2 definitions. Throws a plain Error
 * listing the first defect found; the framework tests run it over every
 * registered definition so a bad part/tool/reading reference fails CI
 * instead of a learner's session.
 */
export function assertHvac3dTaskDefinition(definition: Hvac3dTaskDefinition): void {
  const fail = (message: string): never => {
    throw new Error(`Invalid Tier-2 definition ${definition.id}: ${message}`);
  };
  if (!definition.id || !definition.lessonId) fail('id and lessonId are required');
  const partIds = new Set<string>();
  for (const part of definition.scene.parts) {
    if (!part.id || !part.label) fail('every scene part needs an id and a label');
    if (partIds.has(part.id)) fail(`duplicate scene part ${part.id}`);
    partIds.add(part.id);
  }
  const taskIds = new Set<string>();
  for (const task of definition.tasks) {
    if (taskIds.has(task.id)) fail(`duplicate task ${task.id}`);
    taskIds.add(task.id);
    if (!task.feedback.correct || !task.feedback.incorrect)
      fail(`task ${task.id} needs correct and incorrect feedback`);
    for (const partId of task.safetyPartIds ?? [])
      if (!partIds.has(partId)) fail(`task ${task.id} flags unknown safety part ${partId}`);
    switch (task.kind) {
      case 'identify-part':
        if (!partIds.has(task.partId)) fail(`task ${task.id} targets unknown part ${task.partId}`);
        break;
      case 'attach-tool': {
        if (!partIds.has(task.partId)) fail(`task ${task.id} targets unknown part ${task.partId}`);
        const toolIds = new Set(task.tools.map((tool) => tool.id));
        if (toolIds.size !== task.tools.length) fail(`task ${task.id} has duplicate tools`);
        if (!toolIds.has(task.toolId))
          fail(`task ${task.id} correct tool ${task.toolId} is not among its tool options`);
        break;
      }
      case 'set-part-state': {
        if (!partIds.has(task.partId)) fail(`task ${task.id} targets unknown part ${task.partId}`);
        if (!task.options.some((option) => option.value === task.value))
          fail(`task ${task.id} correct state is not among its options`);
        if (!(task.partId in definition.initialPartStates))
          fail(`task ${task.id} part ${task.partId} has no initial state`);
        break;
      }
      case 'read-value':
        if ((task.tolerancePct ?? 10) <= 0) fail(`task ${task.id} tolerance must be positive`);
        break;
      default:
        fail(`task ${(task as { id: string }).id} has an unknown kind`);
    }
  }
  // The readings model must at least run against the initial state without
  // throwing. A read-value reading may legitimately appear only after an
  // earlier attach/set task changes the scene state, so its availability is
  // the author's contract, proven by the definition's end-to-end test.
  definition.readings({
    partStates: { ...definition.initialPartStates },
    attachments: {},
    identifiedPartIds: [],
  });
}

export const HVAC_3D_TASK_DEFINITIONS: readonly Hvac3dTaskDefinition[] = HVAC_3D_TASK_EXAMPLES;

export function getHvac3dTaskDefinition(
  lessonId: string,
): Hvac3dTaskDefinition | undefined {
  return HVAC_3D_TASK_DEFINITIONS.find((definition) => definition.lessonId === lessonId);
}

export function getHvac3dTaskDefinitionById(
  simulationId: string,
  lessonId: string,
): Hvac3dTaskDefinition | undefined {
  return HVAC_3D_TASK_DEFINITIONS.find(
    (definition) => definition.id === simulationId && definition.lessonId === lessonId,
  );
}

export type { Hvac3dScenePart, Hvac3dTaskKind };
