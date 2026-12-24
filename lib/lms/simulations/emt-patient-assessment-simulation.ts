/**
 * lib/lms/simulations/emt-patient-assessment-simulation.ts
 *
 * Patient assessment lab for the EMT program: scene size-up, primary
 * assessment (ABCs), vitals and GCS with worked numbers, SAMPLE history,
 * and the transport decision. Built on the generic scenario engine
 * (lib/lms/scenario-simulation.ts); renders in the clinic immersive
 * environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const EMT_PATIENT_ASSESSMENT_SIM_ID = 'emt-patient-assessment-lab';

export const EMT_PATIENT_ASSESSMENT_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: EMT_PATIENT_ASSESSMENT_SIM_ID,
  title: 'Patient Assessment Lab — Size-Up to Transport Decision',
  description:
    'Run one full EMT patient assessment: make the scene safe, work the primary assessment in order, score the GCS, take and read vitals, gather SAMPLE, and make the transport call.',
  setting:
    'You are first on scene for a 58-year-old man found slumped in a kitchen chair by his wife. A dog is barking behind a closed door. Everything you do happens in assessment order.',
  badges: ['National EMS Education Standards', 'Patient assessment', 'Scenario lab'],
  objectives: [
    'Complete scene size-up before touching the patient',
    'Work the primary assessment in ABC order and treat what kills first',
    'Score the Glasgow Coma Scale from its three components',
    'Recognize shock from vitals and trend, not one number',
  ],
  steps: [
    {
      kind: 'inspect',
      id: 'scene-sizeup',
      title: 'Size up the scene',
      prompt: 'Before you reach the patient, read the scene. Flag every item that is a hazard or a required action before contact.',
      objective: 'Complete scene size-up before touching the patient',
      items: [
        { id: 'dog', label: 'Dog barking behind a closed door', observation: 'Door is shut but not latched.', defect: true },
        { id: 'bsi', label: 'Gloves and eye protection in your jump bag', observation: 'Stocked and in date.', defect: false },
        { id: 'smell', label: 'Faint gas smell near the stove', observation: 'One burner knob is on with no flame.', defect: true },
        { id: 'wife', label: 'Wife present and calm enough to answer questions', observation: 'She called 911 and is at the table.', defect: false },
        { id: 'count', label: 'Second patient mentioned — "his brother just left"', observation: 'Brother was in the house an hour ago, now gone.', defect: false },
      ],
      pointsEach: 3,
    },
    {
      kind: 'decide',
      id: 'primary-order',
      title: 'Primary assessment order',
      prompt: 'The patient is unresponsive to voice, with slow, shallow, snoring respirations and a weak radial pulse. What is the first intervention?',
      objective: 'Work the primary assessment in ABC order and treat what kills first',
      options: [
        'Take a full set of vitals and a blood glucose before intervening',
        'Open the airway (jaw thrust/head-tilt as indicated), suction if needed, and assist ventilations with a BVM — airway and breathing kill first',
        'Start a SAMPLE history with the wife while your partner watches him',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'An unresponsive patient with inadequate breathing is dying in front of you. Assessment steps that do not fix the airway wait until the airway is fixed.',
      points: 15,
    },
    {
      kind: 'calculate',
      id: 'gcs-score',
      title: 'Score the GCS',
      prompt: 'After airway maneuvers: he opens his eyes to pain (2), makes incomprehensible sounds (2), and withdraws from pain (4). Add the three components and enter his Glasgow Coma Scale score.',
      objective: 'Score the Glasgow Coma Scale from its three components',
      answer: 8,
      unit: 'points',
      tolerancePct: 1,
      points: 12,
      explanation:
        'Eye 2 + Verbal 2 + Motor 4 = GCS 8. A GCS of 8 or less is the classic threshold for a patient who cannot protect his airway — it drives the transport priority and the receiving-facility notification.',
    },
    {
      kind: 'decide',
      id: 'shock-read',
      title: 'Read the vitals',
      prompt: 'Vitals now: HR 118, BP 92/58, RR 24, SpO2 94% on oxygen, skin pale, cool, and sweaty; glucose 102. What does this set say?',
      objective: 'Recognize shock from vitals and trend, not one number',
      options: [
        'Stable — the blood pressure is above 90 systolic',
        'Compensated-to-decompensating shock pattern: tachycardia, narrow margin pressure, tachypnea, and cool clammy skin together — treat for shock, keep him warm, rapid transport, reassess every 5 minutes',
        'Anxiety — the heart rate is from the dog barking',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'decide',
      id: 'transport-call',
      title: 'The transport decision',
      prompt: 'He remains GCS 8 with assisted ventilations, 25 minutes from the trauma center, 8 minutes from a community hospital. ALS intercept is available in 10 minutes. What is the EMT call?',
      objective: 'Recognize shock from vitals and trend, not one number',
      options: [
        'Wait on scene for ALS no matter how long it takes',
        'Begin transport now toward the appropriate facility, request the ALS intercept en route, and give early notification — scene time for a critical medical patient stays under 10 minutes',
        'Transport to the closest facility regardless of capability and let them sort it out',
      ],
      correct: 1,
      points: 12,
    },
  ],
  syllabusTopics: [
    { topic: 'Patient Assessment', coverage: 'full', note: 'Size-up, primary assessment, GCS, and transport decision are the exercise.' },
    { topic: 'Shock, Resuscitation & BLS', coverage: 'applied', note: 'Shock recognition is scored from a full vital-sign set.' },
    { topic: 'EMS Systems, Safety & Professional Practice', coverage: 'embedded', note: 'Scene hazards open the lab.' },
  ],
  instructions: [
    'Work in assessment order — the sequence is the skill.',
    'The GCS is computed from its components; the worked math shows after scoring.',
    'A choice that delays a life-threat intervention ends the attempt at zero, the same as it harms a real patient.',
  ],
};
