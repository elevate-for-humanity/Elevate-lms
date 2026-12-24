/**
 * lib/lms/simulations/barber-chemical-texture-simulation.ts
 *
 * Chemical texture lab for the barber program: the full relaxer/texture
 * procedure the old course only taught as "when to stop" — hair analysis,
 * strand test, product strength, sectioning and application order,
 * smoothing and timing, neutralizing, and the record card. Built on the
 * generic scenario engine (lib/lms/scenario-simulation.ts); renders in the
 * barbershop immersive environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const BARBER_CHEMICAL_TEXTURE_SIM_ID = 'barber-chemical-texture-lab';

export const BARBER_CHEMICAL_TEXTURE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: BARBER_CHEMICAL_TEXTURE_SIM_ID,
  title: 'Chemical Texture Lab — Relaxer Service, Full Procedure',
  description:
    'Work a complete sodium hydroxide relaxer retouch: station check, hair and scalp analysis, strand test, strength selection, application order, timing and smoothing, neutralizing, and aftercare.',
  setting:
    'A returning client is booked for a relaxer retouch. His last service was 12 weeks ago. The record card, the analysis, and the clock all have to agree before product touches hair.',
  badges: ['Appendix A RTI — Hair & Scalp Theory', 'Chemical services', 'Scenario lab'],
  objectives: [
    'Reject an unsafe chemical station before the client is seated',
    'Match relaxer strength to hair texture, porosity, and elasticity',
    'Apply retouch product to new growth only, in the correct order',
    'Neutralize completely and verify with pH before styling',
  ],
  steps: [
    {
      kind: 'inspect',
      id: 'station-check',
      title: 'Check the chemical station',
      prompt: 'Walk the station before the client sits down. Flag every item that is a defect — it must be corrected before any chemical service.',
      objective: 'Reject an unsafe chemical station before the client is seated',
      items: [
        { id: 'unlabeled', label: 'Relaxer tub with the label taped over', observation: 'Strength and brand cannot be read.', defect: true },
        { id: 'timer', label: 'Timer on the station', observation: 'Working and set to zero.', defect: false },
        { id: 'protectant', label: 'Protective base cream', observation: 'Open, in date, within reach of the chair.', defect: false },
        { id: 'leftover', label: 'Yesterday\'s mixed product in an open bowl', observation: 'Left out "to use up today".', defect: true },
        { id: 'towels', label: 'Clean towels and a fresh cape', observation: 'Laundered and folded on the clean tray.', defect: false },
        { id: 'gloves', label: 'Gloves two sizes too small, torn box', observation: 'Only damaged gloves available.', defect: true },
      ],
      pointsEach: 3,
    },
    {
      kind: 'decide',
      id: 'analysis-call',
      title: 'Hair and scalp analysis',
      prompt: 'The client\'s scalp shows two small abrasions from a tight hat, and his hair is fine-textured with low elasticity — a test strand snaps with little stretch. What is the correct call?',
      objective: 'Match relaxer strength to hair texture, porosity, and elasticity',
      options: [
        'Proceed with regular strength — abrasions are not in the hair itself',
        'Postpone the chemical service: broken scalp skin plus fragile, low-elasticity hair means no relaxer today; condition, document, and rebook',
        'Proceed with mild strength and work around the abrasions',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Chemical relaxer never goes on broken skin, and low-elasticity hair cannot withstand hydroxide processing. Postponing is the service.',
      points: 15,
    },
    {
      kind: 'calculate',
      id: 'new-growth',
      title: 'Measure the retouch zone',
      prompt: 'Hair grows about 0.5 inch per month. The last relaxer was 12 weeks (3 months) ago. How many inches of new growth is this retouch worked on? Enter the length in inches (one decimal is fine).',
      objective: 'Apply retouch product to new growth only, in the correct order',
      answer: 1.5,
      unit: 'inches',
      tolerancePct: 10,
      responseScale: 10,
      points: 10,
      explanation:
        '0.5 in/month × 3 months = 1.5 inches of new growth. A retouch is applied to that zone only — overlapping onto previously relaxed hair over-processes it and causes breakage at the line of demarcation.',
    },
    {
      kind: 'decide',
      id: 'strength-selection',
      title: 'Select the strength',
      prompt: 'On a healthy rebooked client: coarse, resistant, virgin hair with normal porosity and good elasticity, never chemically treated. Which strength and base plan is correct?',
      objective: 'Match relaxer strength to hair texture, porosity, and elasticity',
      options: [
        'Mild (for fine/color-treated hair), no base needed anywhere',
        'Super strength, applied directly to the scalp for maximum contact',
        'Regular-to-super strength matched to the strand test, protective base on the scalp and hairline, strand test result recorded before mixing',
      ],
      correct: 2,
      points: 12,
    },
    {
      kind: 'decide',
      id: 'application-order',
      title: 'Application order',
      prompt: 'Product is mixed after the strand test passes. Where does application begin, and what is protected from overlap?',
      objective: 'Apply retouch product to new growth only, in the correct order',
      options: [
        'At the hairline first, then the crown, overlapping 1 inch onto relaxed hair to blend',
        'At the most resistant area (usually the back/nape and crown), working in ¼-inch partings on new growth only, hairline and previously relaxed lengths last/never',
        'Everywhere at once, as fast as possible, then smooth in any order',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Overlapping hydroxide relaxer onto previously relaxed hair dissolves the already-weakened bonds — the hair breaks at the overlap line. Retouch means new growth only.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'timing-smoothing',
      title: 'Timing and smoothing',
      prompt: 'The manufacturer\'s maximum for this strength is 18 minutes including application. At minute 12 the hair is at about 75% of the target straightness. What does correct procedure do?',
      objective: 'Apply retouch product to new growth only, in the correct order',
      options: [
        'Keep smoothing with the back of the comb, checking every few minutes, and rinse at or before the 18-minute ceiling when the target is reached',
        'Add heat from a dryer to speed it past the ceiling safely',
        'Leave it 25 minutes — coarse hair always needs extra time',
      ],
      correct: 0,
      hardFailOptions: [1, 2],
      hardFailMessage:
        'The manufacturer\'s maximum processing time is a hard ceiling, and added heat accelerates hydroxide unpredictably. Exceeding either risks chemical burns and hair loss.',
      points: 12,
    },
    {
      kind: 'decide',
      id: 'neutralize-verify',
      title: 'Neutralize and verify',
      prompt: 'After a thorough lukewarm rinse, what completes the service chemically?',
      objective: 'Neutralize completely and verify with pH before styling',
      options: [
        'Style immediately — rinsing removes the relaxer',
        'Neutralizing shampoo worked through at least twice until the indicator shows no pink (alkalinity gone, pH back toward neutral), then condition',
        'One quick shampoo with any product on the backbar',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Rinsing alone does not stop hydroxide action. Un-neutralized relaxer keeps processing and can burn the scalp hours later; the indicator shampoo exists to prove the chemistry is stopped.',
      points: 15,
    },
  ],
  syllabusTopics: [
    { topic: 'Hair & Scalp Theory, Disorders, and Treatments', coverage: 'full', note: 'Analysis, elasticity, and the postpone decision are scored with hard fails.' },
    { topic: 'Hair Cutting Theory, Tool Safety, and Techniques', coverage: 'partial', note: 'Chemical technique only; cutting technique is covered by the station lab.' },
    { topic: 'Infection Control & Bloodborne Pathogens (OSHA)', coverage: 'embedded', note: 'The station inspection opens the lab.' },
  ],
  instructions: [
    'Judge every station item, then work the decisions in service order.',
    'Calculations are entered as numbers; the worked solution is shown after scoring.',
    'A choice that breaks a chemical-safety rule ends the attempt at zero, the same as it ends a real service.',
  ],
};
