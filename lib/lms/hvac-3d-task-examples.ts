import { subcooling, superheat } from '@/lib/lms/hvac-system-model';
import { hvacLessonSimulations } from '@/lib/lms/hvac-simulations';
import type {
  Hvac3dTaskDefinition,
  Hvac3dModelState,
} from '@/lib/lms/hvac-3d-task-engine';
import type { HvacSimulationReading } from '@/lib/lms/hvac-simulation-types';

/**
 * Worked Tier-2 example definitions. These prove the framework end to end:
 * every task kind, per-error and safety feedback, and a readings model whose
 * values only become available once the learner's earlier scene work makes
 * them measurable. Authored content for further chapters follows this exact
 * shape — one definition per lesson, tasks in performance order.
 *
 * This example targets Chapter 2 ("System Operation, Tools, Components and
 * Shop Safety") on the residential condenser scene whose parts and teaching
 * notes already exist in lib/lms/hvac-simulations.ts ('hvac-module-1').
 */

const condenser = hvacLessonSimulations['hvac-module-1'];

const condenserParts = [
  ...condenser.hotspots.map((hotspot) => ({
    id: hotspot.id,
    label: hotspot.label,
    description: hotspot.description,
  })),
  {
    id: 'disconnect',
    label: 'Disconnect Switch',
    description:
      'The service disconnect on the wall beside the condenser. Opening it isolates line voltage from the unit so component work can begin. Lock it out before opening the electrical compartment.',
  },
];

/** Synthetic steady-state model for the example condenser. */
function condenserReadings(state: Hvac3dModelState): HvacSimulationReading[] {
  const readings: HvacSimulationReading[] = [
    {
      id: 'disconnect-state',
      label: 'Disconnect',
      value: state.partStates['disconnect'] === 'open' ? 'Open — unit isolated' : 'Closed — unit energized',
      status: state.partStates['disconnect'] === 'open' ? 'normal' : 'danger',
    },
  ];
  if (state.attachments['service-valves'] === 'manifold-gauge-set') {
    // Fixed modeled operating point: suction saturation 42 °F with a 52 °F
    // suction line, liquid saturation 105 °F with a 95 °F liquid line.
    readings.push(
      { id: 'suction-pressure', label: 'Suction pressure', value: 58, unit: 'psig', status: 'neutral' },
      {
        id: 'superheat',
        label: 'Superheat',
        value: superheat(52, 42),
        unit: '°F',
        status: 'normal',
      },
      {
        id: 'subcooling',
        label: 'Subcooling',
        value: subcooling(105, 95),
        unit: '°F',
        status: 'normal',
      },
    );
  }
  return readings;
}

export const HVAC_3D_CONDENSER_EXAMPLE: Hvac3dTaskDefinition = {
  id: 'hvac-3d:chapter-02:v1',
  version: 'v1',
  lessonId: 'a80053bb-03c2-4533-a3b8-60c3b92ceaeb',
  chapter: 2,
  title: 'Condenser components, isolation and first readings — hands-on',
  scenario:
    'You are at a residential split system for a no-cooling call. Work the outdoor unit in the order a technician would: identify the components you will touch, isolate power, connect your gauges, and report the superheat the system is running. All readings and records in this activity are simulated.',
  objective:
    'Identify condenser components in the scene, isolate the unit, attach a manifold gauge set to the service valves, and read superheat from the system model.',
  scene: { id: 'condenser-glb', label: 'Residential condenser unit', parts: condenserParts },
  initialPartStates: { disconnect: 'closed' },
  tasks: [
    {
      kind: 'identify-part',
      id: 'identify-compressor',
      title: 'Find the compressor',
      prompt: 'Select the compressor in the scene.',
      partId: 'compressor',
      feedback: {
        correct:
          'That is the compressor — it raises low-pressure vapor to high-pressure, high-temperature vapor for the condenser coil.',
        incorrect: 'That is not the compressor. Look inside the lower section of the cabinet.',
      },
    },
    {
      kind: 'identify-part',
      id: 'identify-capacitor',
      title: 'Find the capacitor',
      prompt: 'Select the run capacitor in the scene.',
      partId: 'capacitor',
      feedback: {
        correct:
          'That is the dual-run capacitor in the electrical compartment — the most common failure point on this unit.',
        incorrect:
          'That is not the capacitor. Look for the cylinder mounted inside the electrical compartment panel.',
      },
    },
    {
      kind: 'set-part-state',
      id: 'isolate-power',
      title: 'Isolate the unit',
      prompt: 'Set the disconnect switch to isolate the unit before any component work.',
      partId: 'disconnect',
      value: 'open',
      options: [
        { value: 'open', label: 'Open — isolated and locked out' },
        { value: 'closed', label: 'Closed — unit energized', safety: true },
      ],
      feedback: {
        correct: 'Power is isolated. Component identification and service work can proceed safely.',
        incorrect: 'The unit is still energized. Open the disconnect and lock it out first.',
        safety:
          'Safety stop: never open the electrical compartment or touch components while the disconnect is closed. Isolate and lock out the power first.',
      },
    },
    {
      kind: 'attach-tool',
      id: 'attach-gauges',
      title: 'Connect the manifold gauge set',
      prompt: 'Attach the manifold gauge set where it can read system pressures.',
      toolId: 'manifold-gauge-set',
      partId: 'service-valves',
      tools: [
        { id: 'manifold-gauge-set', label: 'Manifold gauge set' },
        { id: 'clamp-meter', label: 'Clamp meter' },
        { id: 'vacuum-pump', label: 'Vacuum pump' },
        { id: 'refrigerant-scale', label: 'Refrigerant scale' },
      ],
      safetyPartIds: ['capacitor'],
      feedback: {
        correct:
          'Gauges are on the service valves. The model now reports suction pressure, superheat and subcooling.',
        incorrect:
          'Pressures are read at the service valves on the refrigerant lines — connect the gauge set there.',
        safety:
          'Safety stop: gauge hoses connect to refrigerant service ports only — never to electrical components such as the capacitor.',
      },
    },
    {
      kind: 'read-value',
      id: 'read-superheat',
      title: 'Report the superheat',
      prompt: 'Read the superheat from the gauge model and report it in °F.',
      readingId: 'superheat',
      tolerancePct: 10,
      feedback: {
        correct:
          'Superheat is 10 °F — suction line 52 °F over a 42 °F saturation temperature. Recorded for this simulated call.',
        incorrect:
          'Check the model readings again: superheat is the suction line temperature minus the saturation temperature.',
      },
    },
  ],
  readings: condenserReadings,
  sources: [
    {
      label: 'OSHA: Electrical work practices',
      url: 'https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.333',
    },
    {
      label: 'Copeland: Superheat and subcooling measurements',
      url: 'https://copeland.custhelp.com/app/answers/detail/a_id/955/~/operating-superheat%2C-subcooling-and-net-oil-pressure',
    },
  ],
};

export const HVAC_3D_TASK_EXAMPLES: readonly Hvac3dTaskDefinition[] = [HVAC_3D_CONDENSER_EXAMPLE];
