/**
 * lib/lms/simulations/cdl-pre-trip-inspection-simulation.ts
 *
 * Pre-trip inspection lab for the CDL program: the ELDT inspection
 * sequence worked in order — engine compartment, cab and engine start,
 * the air brake test with its numbers, lights and coupling, and the
 * out-of-service calls a driver must make. Built on the generic scenario
 * engine (lib/lms/scenario-simulation.ts); renders in the workshop
 * immersive environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const CDL_PRE_TRIP_INSPECTION_SIM_ID = 'cdl-pre-trip-inspection-lab';

export const CDL_PRE_TRIP_INSPECTION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CDL_PRE_TRIP_INSPECTION_SIM_ID,
  title: 'Pre-Trip Inspection Lab — Work the Sequence, Make the Calls',
  description:
    'Inspect a combination vehicle the way the CDL skills test and the road demand: engine compartment, in-cab checks, the three-part air brake test with real numbers, coupling, and lights — and refuse what must be refused.',
  setting:
    'Yard, 5:40 a.m. Your tractor-trailer is loaded for a 300-mile run. The inspection you are about to do is the one that decides whether this truck rolls at all.',
  badges: ['FMCSA ELDT — 49 CFR 380 App. A', 'Pre-trip inspection', 'Scenario lab'],
  objectives: [
    'Work the inspection in a repeatable sequence, front to back',
    'Perform and judge the air brake test by its numeric limits',
    'Place a vehicle out of service for defects that require it',
    'Verify coupling and lights before the wheels turn',
  ],
  steps: [
    {
      kind: 'inspect',
      id: 'engine-compartment',
      title: 'Engine compartment',
      prompt: 'Raise the hood and work the compartment. Flag every defect.',
      objective: 'Work the inspection in a repeatable sequence, front to back',
      items: [
        { id: 'belt', label: 'Serpentine belt', observation: 'Cracked across the ribs, fraying at one edge.', defect: true },
        { id: 'oil', label: 'Oil level on the dipstick', observation: 'Between the marks, no metal sheen.', defect: false },
        { id: 'hose', label: 'Coolant hose at the radiator', observation: 'Bulging and soft near the clamp.', defect: true },
        { id: 'steering', label: 'Steering box and linkage', observation: 'Mounted tight, no leaks, no play beyond spec.', defect: false },
        { id: 'leafspring', label: 'Front leaf spring', observation: 'One leaf shifted and cracked at the center bolt.', defect: true },
      ],
      pointsEach: 3,
    },
    {
      kind: 'calculate',
      id: 'air-brake-test',
      title: 'The applied-pressure test',
      prompt: 'Engine off, brakes released then fully applied, system at full pressure. After the initial drop settles, the gauge falls 4 psi in one minute on this combination vehicle. The limit for a combination vehicle is 3 psi per minute. By how many psi does this truck EXCEED the limit? Enter the number.',
      objective: 'Perform and judge the air brake test by its numeric limits',
      answer: 1,
      unit: 'psi',
      tolerancePct: 1,
      points: 10,
      explanation:
        '4 psi measured − 3 psi allowed = 1 psi over the limit — and over is over: this truck fails the air brake test and does not roll until the leak is found and repaired. (Single vehicles: 2 psi/min; combination vehicles: 3 psi/min.)',
    },
    {
      kind: 'decide',
      id: 'brake-call',
      title: 'The brake call',
      prompt: 'With that air loss, plus the cracked leaf spring found earlier, dispatch says "run it to the shop 40 miles away, it\'ll be fine." What does the driver do?',
      objective: 'Place a vehicle out of service for defects that require it',
      options: [
        'Drive it gently to the shop — dispatch accepted the risk',
        'Refuse the dispatch: a failed air brake test and a cracked spring are out-of-service defects. The truck is repaired where it sits or towed — no load, no miles, no exceptions',
        'Take the load but stay off the interstate',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'A driver who rolls a vehicle with a failed air brake test owns the outcome, not dispatch. Out-of-service defects are repaired before movement — that refusal is protected, professional conduct.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'coupling-check',
      title: 'Verify the coupling',
      prompt: 'You backed under the trailer and heard the jaws close. What proves the coupling before you pull?',
      objective: 'Verify coupling and lights before the wheels turn',
      options: [
        'The sound of the jaws is enough — pull forward',
        'Tug test with the trailer brakes set, then a visual check underneath: jaws closed around the kingpin shank (not the head), release handle seated, safety latch in place, no gap between apron and fifth wheel',
        'Raise the landing gear fully and check again at the first stop',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'A high-hook or false coupling drops the trailer on the road. The tug test plus the visual check — shank, not head; no daylight at the apron — is the proof, and it happens before the gear comes up.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'light-check',
      title: 'The light check',
      prompt: 'One trailer side-marker light is out and the left turn signal on the trailer flashes fast. Everything else works. It is still dark. What happens?',
      objective: 'Verify coupling and lights before the wheels turn',
      options: [
        'Roll — marker lights are cosmetic in most states',
        'Replace the bulbs/LED units now and re-check: required lamps must all work before the vehicle moves, and a fast flash signals a circuit fault to find, not ignore',
        'Note it on the DVIR for the next driver',
      ],
      correct: 1,
      points: 10,
    },
  ],
  syllabusTopics: [
    { topic: 'Vehicle Systems & Pre-Trip Inspection', coverage: 'full', note: 'The inspection sequence and its calls are the exercise.' },
    { topic: 'Safe Driving Practices & Hazard Perception', coverage: 'partial', note: 'Roadworthiness judgments only; driving practice is behind-the-wheel.' },
    { topic: 'Orientation, CDL Requirements & the ELDT Rule', coverage: 'embedded', note: 'DVIR and out-of-service discipline run through the lab.' },
  ],
  instructions: [
    'Work the sequence in order — inspectors and examiners both grade the order.',
    'Numbers decide the brake test. Over the limit is a fail, full stop.',
    'A choice that rolls an unsafe vehicle ends the attempt at zero, the same as it ends a driving career.',
  ],
};
