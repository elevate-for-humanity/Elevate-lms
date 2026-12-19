/**
 * Shared transport types for Tier-2 (fully interactive 3D) HVAC exercises.
 *
 * A Tier-2 exercise is an ordered list of tasks a learner performs directly
 * on a named-part 3D scene: identify a part, attach a tool to a part, set a
 * part's state, or read a value from the scene's system model. These types
 * are the client-safe half of the framework — answer keys, correct targets
 * and scoring rules stay on the server in lib/lms/hvac-3d-task-engine.ts,
 * exactly as the 2D engine keeps its keys out of hvac-simulation-types.ts.
 *
 * The action log deliberately reuses the 2D envelope: requests carry the
 * same { courseId, lessonId, simulationId, expectedRevision, requestId,
 * action } shape and saved histories keep the same schemaVersion-1 event
 * list in interaction_progress.answers, so the existing route replays 3D
 * attempts with the same optimistic-concurrency machinery.
 */
import type {
  HvacSimulationAction,
  HvacSimulationFeedback,
  HvacSimulationProgress,
  HvacSimulationReading,
} from '@/lib/lms/hvac-simulation-types';

export type { HvacSimulationFeedback, HvacSimulationProgress, HvacSimulationReading };

/** A named, interactable part of a scene. Geometry lives in the scene component. */
export type Hvac3dScenePart = {
  id: string;
  label: string;
  description?: string;
};

/** The scene identity a Tier-2 definition binds its tasks to. */
export type Hvac3dSceneRef = {
  /** Stable scene key the lesson page uses to pick a renderer (e.g. 'condenser-glb'). */
  id: string;
  label: string;
  parts: Hvac3dScenePart[];
};

export type Hvac3dTaskKind = 'identify-part' | 'attach-tool' | 'set-part-state' | 'read-value';

/**
 * Learner actions for Tier-2 tasks. Each action names the task it answers so
 * a replayed log can be validated against the definition's task order.
 */
export type Hvac3dAction =
  | { type: 'interact-part'; taskId: string; partId: string }
  | { type: 'attach-tool'; taskId: string; toolId: string; partId: string }
  | { type: 'set-part-state'; taskId: string; partId: string; value: string | number }
  | { type: 'submit-reading'; taskId: string; value: number };

/** Every action the shared history envelope can carry, 2D and 3D alike. */
export type HvacEngineAction = HvacSimulationAction | Hvac3dAction;

/** The current task as the client may see it — correct targets are stripped. */
export type Hvac3dTaskPrompt = {
  id: string;
  kind: Hvac3dTaskKind;
  title: string;
  prompt: string;
  /** attach-tool: the tools the learner may choose from. */
  toolOptions?: Array<{ id: string; label: string }>;
  /** set-part-state: the states the target part may be set to. */
  stateOptions?: Array<{ value: string | number; label: string }>;
  /** read-value: the reading to report and its display unit. */
  readingId?: string;
  readingLabel?: string;
  readingUnit?: string;
};

export type Hvac3dTaskView = {
  id: string;
  version: string;
  lessonId: string;
  chapter: number;
  title: string;
  scenario: string;
  objective: string;
  scene: Hvac3dSceneRef;
  task: Hvac3dTaskPrompt | null;
  taskNumber: number;
  taskCount: number;
  /** Current part states (e.g. disconnect: 'open'), keyed by part id. */
  partStates: Record<string, string | number>;
  /** Tools currently attached, keyed by part id. */
  attachments: Record<string, string>;
  /** Parts the learner has correctly identified so far in this attempt. */
  identifiedPartIds: string[];
  readings: HvacSimulationReading[];
  finished: boolean;
  passed: boolean;
  score: number | null;
  feedback: HvacSimulationFeedback | null;
  sources: Array<{ label: string; url: string }>;
};

export type Hvac3dTaskResponse = {
  success: true;
  simulation: Hvac3dTaskView;
  progress: HvacSimulationProgress;
};

export type Hvac3dTaskRequest = {
  courseId: string;
  lessonId: string;
  simulationId: string;
  expectedRevision: number;
  requestId: string;
  action: Hvac3dAction | { type: 'reset' };
};

/**
 * The contract a scene renderer must satisfy for Hvac3dTaskPlayer: it
 * receives the named parts plus interaction callbacks and renders them
 * however it likes (GLB viewer, procedural three.js scene, or a fallback
 * part list). It never sees correct targets or scores.
 */
export type Hvac3dSceneRenderProps = {
  parts: Hvac3dScenePart[];
  partStates: Record<string, string | number>;
  attachments: Record<string, string>;
  identifiedPartIds: string[];
  selectedPartId: string | null;
  activeTask: Hvac3dTaskPrompt | null;
  disabled: boolean;
  /** Pointer interaction with a part in the scene (click/tap/keyboard). */
  onPartInteract: (partId: string) => void;
  onSelectPart: (partId: string | null) => void;
};
