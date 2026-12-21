import 'server-only';

import { hvacLessonSimulations } from '@/lib/lms/hvac-simulations';
import { subcooling, superheat } from '@/lib/lms/hvac-system-model';
import type {
  Hvac3dLabView,
  HvacSimulationAction,
  HvacSimulationFeedback,
  HvacSimulationReading,
} from '@/lib/lms/hvac-simulation-types';

/**
 * Tier-2 3D lab: the learner works on the 3D condenser unit itself —
 * identifying components on the model, connecting manifold gauges to the
 * service valves in the scene, and testing the run capacitor at its
 * terminals. Definitions and answer keys stay on the server; the API route
 * replays the learner's actions through this engine and scores them exactly
 * like the chapter simulations (100 − 10 per mistake, pass at 80).
 */
export const HVAC_3D_LAB_VERSION = 'v1';
export const HVAC_3D_LAB_PASSING_SCORE = 80;
export const HVAC_3D_LAB_MAX_ACTIONS = 300;

/** The pilot lesson: "How HVAC Systems Work" in the EPA 608 course. */
export const HVAC_3D_PILOT_LESSON_ID = 'ee8c4e3a-b1c6-51bf-acd5-2836c8b16e56';

export class Hvac3dActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Hvac3dActionError';
  }
}

type LabHotspot = {
  id: string;
  label: string;
  description: string;
  position: [number, number, number];
};

export type Hvac3dLabDefinition = {
  id: string;
  version: string;
  lessonId: string;
  title: string;
  scenario: string;
  objective: string;
  modelPath: string;
  hotspots: LabHotspot[];
  /** Identification prompts are issued in this order. */
  promptOrder: string[];
  valves: Array<{
    id: string;
    label: string;
    position: [number, number, number];
  }>;
  hoses: Array<{
    hoseId: string;
    label: string;
    color: string;
    correctValveId: string;
    wrongValveFeedback: string;
  }>;
  gaugeScenario: {
    suctionPressurePsig: number;
    headPressurePsig: number;
    suctionLineTempF: number;
    evaporatingSatTempF: number;
    condensingSatTempF: number;
    liquidLineTempF: number;
  };
  capacitor: {
    componentId: string;
    nameplateMicrofarads: number;
    measuredMicrofarads: number;
    tolerancePercent: number;
    steps: Array<{ id: string; label: string }>;
    verdicts: Array<{ id: string; label: string }>;
    correctVerdict: string;
  };
  sources: Array<{ label: string; url: string }>;
};

export type Hvac3dLabState = {
  identified: string[];
  gauges: Record<string, string>;
  capacitorStepIndex: number;
  capacitorVerdict: string | null;
  mistakes: number;
  actionsProcessed: number;
  feedback: HvacSimulationFeedback | null;
};

const condenser = hvacLessonSimulations['hvac-module-1'];

/**
 * The pilot lab teaches exactly seven components, in this order. The shared
 * module-1 simulation also carries the service disconnect (added for the
 * Tier-2 task example's isolation task), but the disconnect is not one of
 * this lab's identify prompts — pin the lab's set here so additions to the
 * shared scene data do not silently expand the lab.
 */
const HVAC_3D_LAB_IDENTIFY_ORDER = [
  'compressor',
  'fan-motor',
  'capacitor',
  'contactor',
  'condenser-coil',
  'refrigerant-lines',
  'service-valves',
] as const;

export const HVAC_3D_LAB_DEFINITIONS: readonly Hvac3dLabDefinition[] = [
  {
    id: 'hvac-3d:condenser-lab:v1',
    version: HVAC_3D_LAB_VERSION,
    lessonId: HVAC_3D_PILOT_LESSON_ID,
    title: 'Residential Condenser Unit — Hands-On 3D Lab',
    scenario:
      'You are standing at the outdoor unit of a residential split system on a routine cooling check. Work the unit in the order a technician would: learn the components on the machine, connect your manifold gauge set, then test the run capacitor before you judge it. All readings and records in this activity are simulated. Equipment-specific instructions and supervised physical assessment remain separate.',
    objective:
      'Identify the seven condenser components on the 3D unit, connect the manifold hoses to the correct service valves, and test the run capacitor against its nameplate rating.',
    modelPath: condenser.modelPath,
    hotspots: condenser.hotspots
      .filter((hotspot) =>
        (HVAC_3D_LAB_IDENTIFY_ORDER as readonly string[]).includes(hotspot.id),
      )
      .map((hotspot) => ({
        id: hotspot.id,
        label: hotspot.label,
        description: hotspot.description,
        position: [...hotspot.position] as [number, number, number],
      })),
    promptOrder: [...HVAC_3D_LAB_IDENTIFY_ORDER],
    valves: [
      {
        id: 'suction-service-valve',
        label: 'Suction service valve (large vapor line)',
        position: [0.66, 0.5, 0.22],
      },
      {
        id: 'liquid-service-valve',
        label: 'Liquid service valve (small liquid line)',
        position: [0.66, 0.28, 0.22],
      },
    ],
    hoses: [
      {
        hoseId: 'low-side',
        label: 'Blue low-side hose',
        color: '#2563eb',
        correctValveId: 'suction-service-valve',
        wrongValveFeedback:
          'That is the liquid service valve. The blue low-side hose reads suction pressure, so it belongs on the suction service valve — the one on the large vapor line.',
      },
      {
        hoseId: 'high-side',
        label: 'Red high-side hose',
        color: '#dc2626',
        correctValveId: 'liquid-service-valve',
        wrongValveFeedback:
          'That is the suction service valve. The red high-side hose reads discharge pressure, so it belongs on the liquid service valve — the one on the small liquid line.',
      },
    ],
    gaugeScenario: {
      suctionPressurePsig: 118,
      headPressurePsig: 365,
      suctionLineTempF: 54,
      evaporatingSatTempF: 40,
      condensingSatTempF: 105,
      liquidLineTempF: 95,
    },
    capacitor: {
      componentId: 'capacitor',
      nameplateMicrofarads: 35,
      measuredMicrofarads: 29.4,
      tolerancePercent: 10,
      steps: [
        { id: 'discharge', label: 'Discharge the capacitor safely' },
        { id: 'set-meter', label: 'Set the multimeter to microfarads (µF)' },
        { id: 'probe', label: 'Touch the probes to the capacitor terminals' },
      ],
      verdicts: [
        { id: 'within-tolerance', label: 'Within tolerance — return it to service' },
        { id: 'replace', label: 'Out of tolerance — replace the capacitor' },
      ],
      correctVerdict: 'replace',
    },
    sources: [
      {
        label: 'OSHA: Electrical work practices',
        url: 'https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.333',
      },
      {
        label: 'Copeland: Superheat and subcooling measurements',
        url: 'https://copeland.custhelp.com/app/answers/detail/a_id/955/~/operating-superheat%2C-subcooling-and-net-oil-pressure',
      },
      {
        label: 'EPA: Stationary refrigeration service practices',
        url: 'https://www.epa.gov/section608/stationary-refrigeration-service-practice-requirements',
      },
    ],
  },
];

export function getHvac3dLabDefinition(lessonId: string): Hvac3dLabDefinition | undefined {
  return HVAC_3D_LAB_DEFINITIONS.find((definition) => definition.lessonId === lessonId);
}

export function initialHvac3dLabState(): Hvac3dLabState {
  return {
    identified: [],
    gauges: {},
    capacitorStepIndex: 0,
    capacitorVerdict: null,
    mistakes: 0,
    actionsProcessed: 0,
    feedback: null,
  };
}

export function hvac3dLabPhase(
  definition: Hvac3dLabDefinition,
  state: Hvac3dLabState,
): Hvac3dLabView['phase'] {
  if (state.capacitorVerdict) return 'finished';
  if (state.identified.length < definition.promptOrder.length) return 'identify';
  if (definition.hoses.some((hose) => !state.gauges[hose.hoseId])) return 'gauges';
  return 'capacitor';
}

function validateActionKeys(action: HvacSimulationAction) {
  if (!action || typeof action !== 'object' || Array.isArray(action))
    throw new Hvac3dActionError('Invalid 3D lab action');
  const expected =
    action.type === 'hotspot'
      ? ['type', 'hotspotId']
      : action.type === 'attach-gauge'
        ? ['type', 'hoseId', 'valveId']
        : action.type === 'measure'
          ? action.verdict === undefined
            ? ['type', 'componentId', 'step']
            : ['type', 'componentId', 'step', 'verdict']
          : [];
  const actual = Object.keys(action);
  if (
    !expected.length ||
    actual.length !== expected.length ||
    actual.some((key) => !expected.includes(key))
  )
    throw new Hvac3dActionError('Unexpected 3D lab action fields');
}

function applyHotspot(
  definition: Hvac3dLabDefinition,
  state: Hvac3dLabState,
  hotspotId: string,
): Hvac3dLabState {
  if (hvac3dLabPhase(definition, state) !== 'identify')
    throw new Hvac3dActionError('Component identification is already complete in this attempt.');
  const clicked = definition.hotspots.find((hotspot) => hotspot.id === hotspotId);
  if (!clicked) throw new Hvac3dActionError('Unknown component marker');
  const next: Hvac3dLabState = { ...state, identified: [...state.identified] };
  if (state.identified.includes(hotspotId)) {
    next.feedback = {
      kind: 'info',
      message: `You already identified the ${clicked.label}. ${clicked.description}`,
    };
    return next;
  }
  const targetId = definition.promptOrder[state.identified.length];
  const target = definition.hotspots.find((hotspot) => hotspot.id === targetId);
  if (hotspotId !== targetId) {
    next.mistakes += 1;
    next.feedback = {
      kind: 'retry',
      message: `That marker is the ${clicked.label}. Find the ${target?.label ?? 'next component'} on the unit.`,
    };
    return next;
  }
  next.identified.push(hotspotId);
  next.feedback = {
    kind: 'success',
    message: `Correct — that is the ${clicked.label}. ${clicked.description}`,
  };
  return next;
}

function applyAttachGauge(
  definition: Hvac3dLabDefinition,
  state: Hvac3dLabState,
  hoseId: string,
  valveId: string,
): Hvac3dLabState {
  if (hvac3dLabPhase(definition, state) !== 'gauges')
    throw new Hvac3dActionError('Connect the gauges after identifying every component.');
  const hose = definition.hoses.find((item) => item.hoseId === hoseId);
  if (!hose) throw new Hvac3dActionError('Unknown gauge hose');
  const valve = definition.valves.find((item) => item.id === valveId);
  if (!valve) throw new Hvac3dActionError('Unknown service valve');
  if (state.gauges[hoseId])
    throw new Hvac3dActionError('That hose is already connected. Pick the other hose.');
  const next: Hvac3dLabState = { ...state, gauges: { ...state.gauges } };
  if (valveId !== hose.correctValveId) {
    next.mistakes += 1;
    next.feedback = { kind: 'retry', message: hose.wrongValveFeedback };
    return next;
  }
  next.gauges[hoseId] = valveId;
  next.feedback = {
    kind: 'success',
    message: `${hose.label} connected to the ${valve.label}. ${
      definition.hoses.every((item) => next.gauges[item.hoseId])
        ? 'Both hoses are on. Read the manifold readings before moving to the capacitor test.'
        : 'Connect the remaining hose to its service valve.'
    }`,
  };
  return next;
}

function applyMeasure(
  definition: Hvac3dLabDefinition,
  state: Hvac3dLabState,
  action: Extract<HvacSimulationAction, { type: 'measure' }>,
): Hvac3dLabState {
  if (hvac3dLabPhase(definition, state) !== 'capacitor')
    throw new Hvac3dActionError('Test the capacitor after the gauges are connected.');
  const capacitor = definition.capacitor;
  if (action.componentId !== capacitor.componentId)
    throw new Hvac3dActionError('This lab measures the run capacitor.');
  const next: Hvac3dLabState = { ...state };

  if (action.step === 'verdict') {
    if (action.verdict === undefined)
      throw new Hvac3dActionError('A capacitor verdict is required');
    if (!capacitor.verdicts.some((verdict) => verdict.id === action.verdict))
      throw new Hvac3dActionError('Unknown capacitor verdict');
    if (state.capacitorStepIndex < capacitor.steps.length) {
      next.mistakes += 1;
      next.feedback = {
        kind: 'retry',
        message:
          'Measure before you judge: discharge the capacitor, set the meter to microfarads, and probe the terminals first.',
      };
      return next;
    }
    if (action.verdict !== capacitor.correctVerdict) {
      next.mistakes += 1;
      const lowBy = Math.round(
        ((capacitor.nameplateMicrofarads - capacitor.measuredMicrofarads) /
          capacitor.nameplateMicrofarads) *
          100,
      );
      next.feedback = {
        kind: 'retry',
        message: `Check the math: the meter read ${capacitor.measuredMicrofarads} µF against a ${capacitor.nameplateMicrofarads} µF nameplate rating — ${lowBy}% low, beyond the ${capacitor.tolerancePercent}% tolerance. A capacitor that far under rating is replaced, not returned to service.`,
      };
      return next;
    }
    next.capacitorVerdict = action.verdict;
    next.feedback = {
      kind: 'success',
      message: `Correct. At ${capacitor.measuredMicrofarads} µF the capacitor is more than ${capacitor.tolerancePercent}% below its ${capacitor.nameplateMicrofarads} µF rating, so it is replaced. That completes the lab.`,
    };
    return next;
  }

  const expected = capacitor.steps[state.capacitorStepIndex];
  if (!expected) throw new Hvac3dActionError('The capacitor measurement is already complete.');
  if (!capacitor.steps.some((step) => step.id === action.step))
    throw new Hvac3dActionError('Unknown capacitor measurement step');
  if (action.step !== expected.id) {
    next.mistakes += 1;
    next.feedback = {
      kind: action.step === 'probe' && state.capacitorStepIndex === 0 ? 'safety' : 'retry',
      message:
        action.step === 'probe' && state.capacitorStepIndex === 0
          ? 'Never probe a capacitor that has not been discharged — it can hold a charge after power is removed. Discharge it first, then set the meter, then probe.'
          : `Work in order: the next step is “${expected.label}”. Capacitance testing follows the same sequence every time — discharge, meter to µF, then probe.`,
    };
    return next;
  }
  next.capacitorStepIndex += 1;
  next.feedback = {
    kind: 'success',
    message:
      action.step === 'probe'
        ? `The meter reads ${capacitor.measuredMicrofarads} µF. Compare it with the ${capacitor.nameplateMicrofarads} µF nameplate rating and decide whether this capacitor stays or goes.`
        : `${expected.label} — done. Next: ${capacitor.steps[next.capacitorStepIndex]?.label ?? 'decide from the reading'}.`,
  };
  return next;
}

export function applyHvac3dAction(
  definition: Hvac3dLabDefinition,
  state: Hvac3dLabState,
  action: HvacSimulationAction,
): Hvac3dLabState {
  validateActionKeys(action);
  if (state.actionsProcessed >= HVAC_3D_LAB_MAX_ACTIONS)
    throw new Hvac3dActionError('This attempt reached its action limit. Start a new practice attempt.');
  if (state.capacitorVerdict)
    throw new Hvac3dActionError('This attempt is finished. Start a new practice attempt to continue.');
  const counted: Hvac3dLabState = {
    ...state,
    identified: [...state.identified],
    gauges: { ...state.gauges },
    actionsProcessed: state.actionsProcessed + 1,
  };
  if (action.type === 'hotspot') return applyHotspot(definition, counted, action.hotspotId);
  if (action.type === 'attach-gauge')
    return applyAttachGauge(definition, counted, action.hoseId, action.valveId);
  if (action.type === 'measure') return applyMeasure(definition, counted, action);
  throw new Hvac3dActionError('That action belongs to the panel simulation, not the 3D lab.');
}

export function replayHvac3dLab(
  definition: Hvac3dLabDefinition,
  actions: HvacSimulationAction[],
): Hvac3dLabState {
  if (!Array.isArray(actions) || actions.length > HVAC_3D_LAB_MAX_ACTIONS)
    throw new Hvac3dActionError('Invalid or excessive 3D lab history');
  return actions.reduce(
    (state, action) => applyHvac3dAction(definition, state, action),
    initialHvac3dLabState(),
  );
}

function labReadings(definition: Hvac3dLabDefinition, state: Hvac3dLabState): HvacSimulationReading[] {
  const connected = definition.hoses.every((hose) => state.gauges[hose.hoseId]);
  if (!connected) {
    return [
      { id: 'suction-pressure', label: 'Suction pressure', value: '—', unit: 'psig', status: 'neutral' },
      { id: 'head-pressure', label: 'Head pressure', value: '—', unit: 'psig', status: 'neutral' },
      { id: 'superheat', label: 'Superheat', value: '—', unit: '°F', status: 'neutral' },
      { id: 'subcooling', label: 'Subcooling', value: '—', unit: '°F', status: 'neutral' },
    ];
  }
  const scenario = definition.gaugeScenario;
  return [
    {
      id: 'suction-pressure',
      label: 'Suction pressure',
      value: scenario.suctionPressurePsig,
      unit: 'psig',
      status: 'normal',
    },
    {
      id: 'head-pressure',
      label: 'Head pressure',
      value: scenario.headPressurePsig,
      unit: 'psig',
      status: 'normal',
    },
    {
      id: 'superheat',
      label: 'Superheat',
      value: superheat(scenario.suctionLineTempF, scenario.evaporatingSatTempF),
      unit: '°F',
      status: 'normal',
    },
    {
      id: 'subcooling',
      label: 'Subcooling',
      value: subcooling(scenario.condensingSatTempF, scenario.liquidLineTempF),
      unit: '°F',
      status: 'normal',
    },
  ];
}

export function buildHvac3dLabView(
  definition: Hvac3dLabDefinition,
  state: Hvac3dLabState,
): Hvac3dLabView {
  const phase = hvac3dLabPhase(definition, state);
  const finished = phase === 'finished';
  const score = finished ? Math.max(0, 100 - state.mistakes * 10) : null;
  const targetId =
    phase === 'identify' ? definition.promptOrder[state.identified.length] : undefined;
  const target = definition.hotspots.find((hotspot) => hotspot.id === targetId);
  const probed = state.capacitorStepIndex >= definition.capacitor.steps.length;
  return {
    id: definition.id,
    version: definition.version,
    lessonId: definition.lessonId,
    title: definition.title,
    scenario: definition.scenario,
    objective: definition.objective,
    modelPath: definition.modelPath,
    phase,
    phaseNumber: phase === 'identify' ? 1 : phase === 'gauges' ? 2 : 3,
    phaseCount: 3,
    hotspots: definition.hotspots.map((hotspot) => ({
      id: hotspot.id,
      label: hotspot.label,
      position: [...hotspot.position] as [number, number, number],
      identified: state.identified.includes(hotspot.id),
    })),
    prompt: target ? { label: target.label } : null,
    identifiedCount: state.identified.length,
    valves: definition.valves.map((valve) => ({ ...valve, position: [...valve.position] as [number, number, number] })),
    hoses: definition.hoses.map((hose) => ({
      hoseId: hose.hoseId,
      label: hose.label,
      color: hose.color,
      attachedValveId: state.gauges[hose.hoseId] ?? null,
    })),
    readings: labReadings(definition, state),
    capacitor: {
      componentId: definition.capacitor.componentId,
      nameplateMicrofarads: definition.capacitor.nameplateMicrofarads,
      tolerancePercent: definition.capacitor.tolerancePercent,
      steps: definition.capacitor.steps.map((step, index) => ({
        ...step,
        done: index < state.capacitorStepIndex,
      })),
      measuredMicrofarads: probed ? definition.capacitor.measuredMicrofarads : null,
      verdictOptions:
        probed && !state.capacitorVerdict
          ? definition.capacitor.verdicts.map((verdict) => ({ ...verdict }))
          : null,
      verdict: state.capacitorVerdict,
    },
    finished,
    passed: finished && score !== null && score >= HVAC_3D_LAB_PASSING_SCORE,
    score,
    feedback: state.feedback ? { ...state.feedback } : null,
    sources: definition.sources.map((source) => ({ ...source })),
  };
}
