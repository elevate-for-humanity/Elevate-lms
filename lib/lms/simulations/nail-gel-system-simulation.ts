/**
 * lib/lms/simulations/nail-gel-system-simulation.ts
 *
 * Gel system lab for the nail program: system selection (soft vs hard
 * gel), lamp matching and cure discipline, e-file control, safe removal,
 * and the product rules (including why MMA monomer is never used) — the
 * technique layer the old course had no lessons for at all. Built on the
 * generic scenario engine (lib/lms/scenario-simulation.ts); renders in
 * the nail-station immersive environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const NAIL_GEL_SYSTEM_SIM_ID = 'nail-gel-system-lab';

export const NAIL_GEL_SYSTEM_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: NAIL_GEL_SYSTEM_SIM_ID,
  title: 'Gel System Lab — Selection, Cure, and Safe Removal',
  description:
    'Work a gel enhancement service as a system: choose soft or hard gel for the client\'s life, match the lamp, cure in the right sequence, control the e-file, and remove without taking the natural nail with it.',
  setting:
    'Three clients in one day want "gel". Each one needs a different system, and one of them needs to be told no. The station is yours.',
  badges: ['Appendix A RTI — Nail Art & Specialty Services', 'Gel systems', 'Scenario lab'],
  objectives: [
    'Choose soft gel, hard gel, or no enhancement from the client\'s nails and life',
    'Match gel chemistry to the lamp and cure every layer fully',
    'Control e-file speed and grit by the surface being worked',
    'Remove enhancements by soak-off or controlled filing — never by force',
  ],
  steps: [
    {
      kind: 'decide',
      id: 'system-selection',
      title: 'Choose the system',
      prompt: 'Client one: a nurse who must keep nails short, washes hands constantly, and wants strength without length. Client two: a model booked for long sculpted extensions for a shoot. Which pairing is correct?',
      objective: 'Choose soft gel, hard gel, or no enhancement from the client\'s nails and life',
      options: [
        'Hard gel for both — it is the strongest',
        'A soft-gel (soak-off) overlay at natural length for the nurse; hard gel sculpted on forms for the model\'s extensions',
        'Acrylic for both because it cures in air',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'calculate',
      id: 'cure-sequence',
      title: 'Count the cure time',
      prompt: 'This LED gel cures in 60 seconds per layer. A full set is built in this order per hand: base, two builder layers, color, top — and both hands are cured layer by layer, thumbs separately at the end (one extra 60-second cycle per layer for thumbs counts once per layer total). Simpler count the salon actually schedules by: 5 layers × 2 hands × 60 seconds, plus 5 thumb cycles × 60 seconds. How many seconds of lamp time is that in total? Enter seconds.',
      objective: 'Match gel chemistry to the lamp and cure every layer fully',
      answer: 900,
      unit: 'seconds',
      tolerancePct: 2,
      points: 10,
      explanation:
        '5 layers × 2 hands × 60 s = 600 s, plus 5 × 60 s of thumb cycles = 300 s; 900 seconds (15 minutes) of pure cure time. Under-scheduling is how corners get cut — and an under-cured layer is an allergy risk, not a time saving.',
    },
    {
      kind: 'decide',
      id: 'lamp-mismatch',
      title: 'The lamp mismatch',
      prompt: 'The gel polish in hand is labeled UV-cure only (120 seconds under UV). The station lamp is LED-only. What happens?',
      objective: 'Match gel chemistry to the lamp and cure every layer fully',
      options: [
        'Cure it 120 seconds in the LED lamp — time is time',
        'Do not use that polish with this lamp: wavelength, not time, cures gel. An unmatched system under-cures; switch to the LED-matched polish or a UV lamp',
        'Cure each layer twice to make up for it',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Gel cures by wavelength-specific photoinitiators, not by the clock. Under-cured gel keeps free monomer on the skin — the main route to a permanent gel allergy.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'efile-control',
      title: 'E-file control',
      prompt: 'You are finishing an enhancement near the cuticle and then touching up a natural-nail client. Which speed/grit discipline is correct?',
      objective: 'Control e-file speed and grit by the surface being worked',
      options: [
        'One medium bit at high speed for everything — fewer bit changes, faster service',
        'Lower speed and a fine bit near the cuticle and on any natural nail; coarser grits and higher speed stay on the enhancement body only, bit always moving, never parked on one spot',
        'High speed with a coarse bit on the natural nail to "prep" it for adhesion',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'Coarse grit at speed on a natural nail files through the plate in seconds — the rings-of-fire and thinning clients feel for months. Natural nail gets fine grit, low speed, and a moving bit.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'removal-call',
      title: 'The removal',
      prompt: 'A soak-off set is lifting at the edges after 10 minutes in acetone and the client is in a hurry. She suggests you "just pop them off" with a tip. What do you do?',
      objective: 'Remove enhancements by soak-off or controlled filing — never by force',
      options: [
        'Pop them off carefully — they are almost loose anyway',
        'Never pry: prying peels layers of natural plate with the product. Re-wrap with fresh acetone, give it the full soak time, and slide product off only when it releases with light pressure',
        'File the whole set off at high speed instead',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'A pried-off enhancement takes bonded nail plate with it — the damage clients call "gel ruining nails" is removal damage. Soak-off is finished when the product releases, not when the clock is convenient.',
      points: 15,
    },
    {
      kind: 'inspect',
      id: 'product-shelf',
      title: 'Check the product shelf',
      prompt: 'Before the day starts, walk the shelf. Flag every defect.',
      objective: 'Choose soft gel, hard gel, or no enhancement from the client\'s nails and life',
      items: [
        { id: 'mma', label: 'Unlabeled monomer, sweet chemical smell, bargain price', observation: 'Bought from an unlicensed supplier; reads as MMA (methyl methacrylate).', defect: true },
        { id: 'sds', label: 'Safety data sheets in a binder at the station', observation: 'Current, one per product line in use.', defect: false },
        { id: 'expired-gel', label: 'Gel polish 14 months past its expiry', observation: 'Still on the service shelf "for practice".', defect: true },
        { id: 'lamp-log', label: 'Lamp bulb-hour log', observation: 'Bulbs changed on schedule, last entry signed.', defect: false },
        { id: 'shared-file', label: 'Porous file labeled with two clients\' names', observation: 'Kept "because it still has grit".', defect: true },
      ],
      pointsEach: 3,
    },
  ],
  syllabusTopics: [
    { topic: 'Nail Art & Specialty Services', coverage: 'full', note: 'Gel system selection, cure, and removal are the exercise.' },
    { topic: 'Nail Anatomy & Disorders', coverage: 'applied', note: 'Plate protection governs the e-file and removal hard fails.' },
    { topic: 'Sanitation, Disinfection, & State Board Regulations', coverage: 'embedded', note: 'The shelf inspection covers MMA, expiry, and porous-file rules.' },
  ],
  instructions: [
    'Gel is a system: product, lamp, and timing are chosen together or not at all.',
    'Removal is part of the service. Force is never a removal method.',
    'A choice that breaks a safety rule ends the attempt at zero, the same as it ends a real service.',
  ],
};
