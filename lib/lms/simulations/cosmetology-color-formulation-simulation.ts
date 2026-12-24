/**
 * lib/lms/simulations/cosmetology-color-formulation-simulation.ts
 *
 * Color formulation lab for the cosmetology program: the level system,
 * developer selection, mixing ratios, gray coverage, and tonal control —
 * taught as working math, not recognition rules. Built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts); renders in the salon
 * immersive environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const COSMETOLOGY_COLOR_FORMULATION_SIM_ID = 'cosmetology-color-formulation-lab';

export const COSMETOLOGY_COLOR_FORMULATION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: COSMETOLOGY_COLOR_FORMULATION_SIM_ID,
  title: 'Color Formulation Lab — Levels, Developer, and Ratios',
  description:
    'Formulate three real color services: count the levels of lift, choose the developer, do the mixing math, cover gray, and pick the tone that neutralizes what lifting exposes.',
  setting:
    'Three clients, three formulas, one color bench. Every number in this lab comes off the level system and the manufacturer\'s ratio — the same math the state board expects you to show.',
  badges: ['Chemical services', 'Formulation math', 'Scenario lab'],
  objectives: [
    'Count levels of lift between natural and target level',
    'Select developer volume from the lift required',
    'Mix color and developer to the manufacturer ratio by weight',
    'Build a gray-coverage formula and a neutralizing tone',
  ],
  steps: [
    {
      kind: 'calculate',
      id: 'levels-of-lift',
      title: 'Count the lift',
      prompt: 'Client one: natural level 5 (light brown), target level 8 (light blonde). How many levels of lift does the formula need? Enter the number of levels.',
      objective: 'Count levels of lift between natural and target level',
      answer: 3,
      unit: 'levels',
      tolerancePct: 1,
      points: 10,
      explanation:
        '8 − 5 = 3 levels of lift. Every formulation starts with this subtraction: natural level to target level decides whether you are depositing, lifting, or need lightener instead of color.',
    },
    {
      kind: 'decide',
      id: 'developer-choice',
      title: 'Choose the developer',
      prompt: 'Same client: permanent color, 3 levels of lift needed, healthy hair. Which developer does the standard volume guide call for?',
      objective: 'Select developer volume from the lift required',
      options: [
        '10 volume — it lifts up to 3 levels if left longer',
        '20 volume — standard for 1–2 levels and gray coverage',
        '30 volume — the standard choice for 2–3 levels of lift',
        '40 volume — always best for blonding',
      ],
      correct: 2,
      hardFailOptions: [3],
      hardFailMessage:
        '40-volume developer is reserved for high-lift series used per manufacturer direction — reaching for it as a default multiplies damage without adding control.',
      points: 12,
    },
    {
      kind: 'calculate',
      id: 'mix-ratio',
      title: 'Do the mixing math',
      prompt: 'The color line mixes 1:1.5 (color to developer). You measure out 60 g of color. How many grams of developer go in the bowl? Enter grams.',
      objective: 'Mix color and developer to the manufacturer ratio by weight',
      answer: 90,
      unit: 'grams',
      tolerancePct: 2,
      points: 12,
      explanation:
        '60 g × 1.5 = 90 g of developer. Ratios are by weight on a scale — eyeballing changes the effective developer strength and the result.',
    },
    {
      kind: 'decide',
      id: 'gray-formula',
      title: 'Formulate for gray',
      prompt: 'Client two is about 75% gray and wants her natural level 6 back, permanently. What does the formula require?',
      objective: 'Build a gray-coverage formula and a neutralizing tone',
      options: [
        'A fashion shade alone at level 6 — gray takes color the same as pigmented hair',
        'A natural (N/NN) series shade at the target level with 20-volume developer, applied to the grayest areas first with full saturation and full processing time',
        '10-volume developer so the gray is not over-processed',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'decide',
      id: 'neutralize-tone',
      title: 'Kill the brass',
      prompt: 'Client three lifted from level 5 to level 8 and the result reads strong orange-gold. Which tonal direction neutralizes it?',
      objective: 'Build a gray-coverage formula and a neutralizing tone',
      options: [
        'Add more warmth — a golden toner evens it out',
        'A blue-based ash toner: blue sits opposite orange on the color wheel and cancels it',
        'A violet toner — violet cancels everything',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'decide',
      id: 'overlap-call',
      title: 'The overlap call',
      prompt: 'Client three also asks you to "run the lightener through the ends to brighten everything." Her ends are previously lightened, porous, and stretchy when wet. What do you do?',
      objective: 'Select developer volume from the lift required',
      options: [
        'Apply lightener through the ends for the last 10 minutes',
        'Refuse the overlap: lightener on compromised, previously lightened hair will break it. Offer a gloss/toner for the ends instead and document the refusal',
        'Apply it but watch it closely',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Lightener never overlaps onto previously lightened, compromised hair. Porous, stretchy hair has already lost its elasticity — more lightener dissolves it.',
      points: 15,
    },
    {
      kind: 'inspect',
      id: 'bench-check',
      title: 'Check the color bench',
      prompt: 'Before the next client, walk the bench. Flag every defect.',
      objective: 'Mix color and developer to the manufacturer ratio by weight',
      items: [
        { id: 'scale', label: 'Digital scale on the bench', observation: 'Zeroed, with a clean bowl beside it.', defect: false },
        { id: 'unlabeled-dev', label: 'Developer in an unlabeled squeeze bottle', observation: 'Someone decanted it "to save space".', defect: true },
        { id: 'patch-card', label: 'Patch-test record on the client card', observation: 'Dated 48 hours before today\'s first color service.', defect: false },
        { id: 'leftover-color', label: 'Leftover mixed color saved in a closed bottle', observation: 'Labeled "still good — use tomorrow".', defect: true },
        { id: 'timer-bench', label: 'Processing timer', observation: 'Present and working.', defect: false },
      ],
      pointsEach: 3,
    },
  ],
  syllabusTopics: [
    { topic: 'Chemical Services — Color, Perm, Relaxer', coverage: 'full', note: 'Levels, developer, ratio, gray, and tone are worked as calculations and decisions.' },
    { topic: 'Anatomy & Physiology incl. Electricity', coverage: 'partial', note: 'Hair condition judgments (elasticity, porosity) gate the overlap decision.' },
    { topic: 'Infection Control & Safety', coverage: 'embedded', note: 'The bench inspection closes the lab.' },
  ],
  instructions: [
    'Do the math first — every formulation step shows its worked solution after scoring.',
    'Developer and ratio answers follow the standard volume guide and the manufacturer ratio stated in the step.',
    'A choice that breaks a chemical-safety rule ends the attempt at zero, the same as it ends a real service.',
  ],
};
