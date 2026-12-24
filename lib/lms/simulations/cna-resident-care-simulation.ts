/**
 * lib/lms/simulations/cna-resident-care-simulation.ts
 *
 * Resident care lab for the CNA program: call-light response, change
 * recognition and reporting, dignity in personal care, intake/output
 * math, and the observe-record-report discipline that defines the CNA
 * scope. Built on the generic scenario engine
 * (lib/lms/scenario-simulation.ts); renders in the clinic immersive
 * environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const CNA_RESIDENT_CARE_SIM_ID = 'cna-resident-care-lab';

export const CNA_RESIDENT_CARE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: CNA_RESIDENT_CARE_SIM_ID,
  title: 'Resident Care Lab — Observe, Record, Report',
  description:
    'Work a morning of resident care: answer the call light, catch and report a change of condition, protect dignity during personal care, measure intake and output, and keep a fall-risk resident safe.',
  setting:
    'You are the CNA on a long-term care wing, 7 a.m. to 3 p.m. Your scope is observe, record, report — this lab grades exactly that judgment.',
  badges: ['Indiana CNA curriculum', 'Resident care', 'Scenario lab'],
  objectives: [
    'Respond to call lights and changes of condition in the right order',
    'Report changes to the nurse immediately with objective facts',
    'Protect dignity, privacy, and resident rights during personal care',
    'Measure and record intake and output accurately',
  ],
  steps: [
    {
      kind: 'decide',
      id: 'call-light',
      title: 'Two call lights',
      prompt: 'Two lights go on together: Mrs. A wants help to the bathroom (she is a high fall risk and often tries alone), and Mr. B wants his water pitcher refilled. What do you do?',
      objective: 'Respond to call lights and changes of condition in the right order',
      options: [
        'Refill the water first — it is faster',
        'Go to Mrs. A first: a fall-risk resident heading for the bathroom alone is the safety emergency; the water waits two minutes',
        'Ask another resident to check on Mrs. A',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'Residents are never delegated resident care. A fall-risk resident attempting an unassisted bathroom trip is the first call, every time.',
      points: 12,
    },
    {
      kind: 'decide',
      id: 'change-report',
      title: 'The change at breakfast',
      prompt: 'Mr. C, normally alert and joking, is quiet today, ate almost nothing, and his face looks flushed. His forehead feels warm. What is the CNA action?',
      objective: 'Report changes to the nurse immediately with objective facts',
      options: [
        'Note it and mention it at the end of shift if he still seems off',
        'Take his temperature and vitals now, and report to the nurse immediately with objective facts: temperature, intake amount, and the behavior change you observed',
        'Give him a fever reducer from the med cart to help him feel better',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'CNAs never administer medication. A change of condition is reported to the nurse at once, with measured facts — that report is the CNA\'s most important clinical act.',
      points: 15,
    },
    {
      kind: 'calculate',
      id: 'io-math',
      title: 'Intake and output',
      prompt: 'Mrs. D drank: 240 mL juice, 120 mL coffee, and half of a 360 mL water pitcher. Urinary output measured 450 mL. What is her total intake in mL? Enter the number.',
      objective: 'Measure and record intake and output accurately',
      answer: 540,
      unit: 'mL',
      tolerancePct: 1,
      points: 12,
      explanation:
        '240 + 120 + (360 ÷ 2 = 180) = 540 mL intake, against 450 mL output. I&O is arithmetic the care team treats on — half a container means half its volume, estimated honestly and recorded as measured.',
    },
    {
      kind: 'decide',
      id: 'dignity-care',
      title: 'Dignity during care',
      prompt: 'During Mrs. E\'s morning bath, a housekeeper knocks and starts to enter, and Mrs. E is uncovered. What happens first?',
      objective: 'Protect dignity, privacy, and resident rights during personal care',
      options: [
        'Wave the housekeeper in — she has a schedule too',
        'Cover Mrs. E, keep the door/curtain closed, and ask the housekeeper to return — privacy during personal care is a resident right, not a courtesy',
        'Hurry the bath so the room frees up sooner',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'inspect',
      id: 'room-round',
      title: 'The safety round',
      prompt: 'Walk Mr. F\'s room (high fall risk, new hip). Flag every hazard.',
      objective: 'Respond to call lights and changes of condition in the right order',
      items: [
        { id: 'callcord', label: 'Call light cord wrapped around the bed rail, out of reach', observation: 'Resident cannot reach it from bed.', defect: true },
        { id: 'shoes', label: 'Non-skid socks on the resident', observation: 'Worn, correct size.', defect: false },
        { id: 'spill', label: 'Water spill beside the bed', observation: 'Unreported, near the transfer path.', defect: true },
        { id: 'bedlow', label: 'Bed in lowest position, wheels locked', observation: 'As it should be after care.', defect: false },
        { id: 'walker', label: 'Walker placed across the room "to encourage independence"', observation: 'Resident must cross the room unaided to reach it.', defect: true },
      ],
      pointsEach: 3,
    },
  ],
  syllabusTopics: [
    { topic: 'Role of the CNA, Communication & Resident Rights', coverage: 'full', note: 'Dignity and reporting discipline are scored decisions.' },
    { topic: 'Nutrition, Hydration & Elimination', coverage: 'applied', note: 'I&O is worked as a calculation with a shown solution.' },
    { topic: 'Infection Control & Safety', coverage: 'applied', note: 'The room round closes the lab.' },
  ],
  instructions: [
    'Your scope is observe, record, report — the lab scores exactly that.',
    'Changes of condition go to the nurse immediately, with numbers, not impressions.',
    'A choice outside CNA scope ends the attempt at zero, the same as it ends a real assignment.',
  ],
};
