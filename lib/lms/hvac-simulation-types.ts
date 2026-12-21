/** Shared transport types. Answer keys and scoring rules stay on the server. */
export type HvacSimulationPanel =
  | 'workflow'
  | 'system'
  | 'electrical'
  | 'furnace'
  | 'manifold'
  | 'recovery'
  | 'vacuum'
  | 'airflow'
  | 'safety';

export type HvacSimulationControl = {
  id: string;
  label: string;
  type: 'select' | 'range' | 'number';
  value: string | number;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
};

export type HvacSimulationReading = {
  id: string;
  label: string;
  value: string | number;
  unit?: string;
  status: 'neutral' | 'normal' | 'warning' | 'danger';
};

export type HvacSimulationAction =
  | { type: 'set-control'; controlId: string; value: string | number }
  | { type: 'observe' }
  | { type: 'choose'; stageId: string; optionId: string }
  /** Tier-2 3D lab actions: the learner works on the 3D equipment itself. */
  | { type: 'hotspot'; hotspotId: string }
  | { type: 'attach-gauge'; hoseId: string; valveId: string }
  | { type: 'measure'; componentId: string; step: string; verdict?: string };

export type HvacSimulationFeedback = {
  kind: 'info' | 'success' | 'retry' | 'safety';
  message: string;
};

export type HvacSimulationView = {
  id: string;
  version: string;
  lessonId: string;
  chapter: number;
  title: string;
  scenario: string;
  objective: string;
  panel: HvacSimulationPanel;
  controls: HvacSimulationControl[];
  readings: HvacSimulationReading[];
  stage: {
    id: string;
    title: string;
    prompt: string;
    options: Array<{ id: string; label: string }>;
    observationRequired: boolean;
  } | null;
  stageNumber: number;
  stageCount: number;
  observed: boolean;
  finished: boolean;
  passed: boolean;
  score: number | null;
  feedback: HvacSimulationFeedback | null;
  sources: Array<{ label: string; url: string }>;
};

export type HvacSimulationProgress = {
  revision: number;
  attemptCount: number;
  mastered: boolean;
  bestScore: number | null;
  lastSavedAt: string | null;
};

export type HvacSimulationResponse = {
  success: true;
  simulation: HvacSimulationView;
  progress: HvacSimulationProgress;
};

export type HvacSimulationRequest = {
  courseId: string;
  lessonId: string;
  simulationId: string;
  expectedRevision: number;
  requestId: string;
  action: HvacSimulationAction | { type: 'reset' };
};

/**
 * Tier-2 3D lab view. Everything the learner may see: component positions and
 * labels are the question layout; correct valves, the measured capacitor
 * value and the correct verdict stay server-side until the learner earns them.
 */
export type Hvac3dLabPhase = 'identify' | 'gauges' | 'capacitor' | 'finished';

export type Hvac3dLabView = {
  id: string;
  version: string;
  lessonId: string;
  title: string;
  scenario: string;
  objective: string;
  modelPath: string;
  phase: Hvac3dLabPhase;
  phaseNumber: number;
  phaseCount: 3;
  hotspots: Array<{
    id: string;
    label: string;
    position: [number, number, number];
    identified: boolean;
  }>;
  /** The component the learner must find next during the identify phase. */
  prompt: { label: string } | null;
  identifiedCount: number;
  valves: Array<{
    id: string;
    label: string;
    position: [number, number, number];
  }>;
  hoses: Array<{
    hoseId: string;
    label: string;
    color: string;
    attachedValveId: string | null;
  }>;
  readings: HvacSimulationReading[];
  capacitor: {
    componentId: string;
    nameplateMicrofarads: number;
    tolerancePercent: number;
    steps: Array<{ id: string; label: string; done: boolean }>;
    /** Revealed only after the probes touch the terminals. */
    measuredMicrofarads: number | null;
    verdictOptions: Array<{ id: string; label: string }> | null;
    verdict: string | null;
  };
  finished: boolean;
  passed: boolean;
  score: number | null;
  feedback: HvacSimulationFeedback | null;
  sources: Array<{ label: string; url: string }>;
};

export type Hvac3dLabResponse = {
  success: true;
  lab: Hvac3dLabView;
  progress: HvacSimulationProgress;
};
