/**
 * lib/lms/simulations/esthetician-peel-protocol-simulation.ts
 *
 * Chemical exfoliation lab for the esthetician program: peel selection by
 * acid, percentage and pH, Fitzpatrick awareness, contraindication
 * screening, timing, neutralization, and series planning — the technique
 * layer the old course skipped. Built on the generic scenario engine
 * (lib/lms/scenario-simulation.ts); renders in the treatment-room
 * immersive environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const ESTHETICIAN_PEEL_PROTOCOL_SIM_ID = 'esthetician-peel-protocol-lab';

export const ESTHETICIAN_PEEL_PROTOCOL_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: ESTHETICIAN_PEEL_PROTOCOL_SIM_ID,
  title: 'Peel Protocol Lab — Selection, Timing, and Neutralization',
  description:
    'Select and run a chemical peel service end to end: screen the intake, choose acid and strength for the skin in front of you, time and neutralize correctly, and plan the series.',
  setting:
    'A client is booked for "a peel" the way clients book "a facial" — as if it were one thing. Your job is to turn that request into the right protocol, or into a refusal, from the evidence.',
  badges: ['Appendix A RTI — Facial Techniques', 'Chemical exfoliation', 'Scenario lab'],
  objectives: [
    'Screen for the contraindications that stop a peel outright',
    'Match acid type and strength to skin condition and Fitzpatrick type',
    'Time the peel and neutralize according to its chemistry',
    'Plan a peel series with safe spacing and homecare rules',
  ],
  steps: [
    {
      kind: 'inspect',
      id: 'intake-screen',
      title: 'Screen the intake',
      prompt: 'Read the intake and the client in front of you. Flag every finding that is a defect for today\'s peel — it stops or changes the service.',
      objective: 'Screen for the contraindications that stop a peel outright',
      items: [
        { id: 'isotretinoin', label: 'Isotretinoin finished 3 months ago', observation: 'Client completed a course three months back.', defect: true },
        { id: 'coldsore', label: 'Active cold sore at the lip border', observation: 'Visible, crusted lesion, started yesterday.', defect: true },
        { id: 'spf', label: 'Daily SPF 30 user', observation: 'Uses sunscreen daily, brought it with her.', defect: false },
        { id: 'waxed', label: 'Upper lip waxed yesterday', observation: 'Waxing service 24 hours ago at another salon.', defect: true },
        { id: 'fitz', label: 'Fitzpatrick V, history of dark marks after breakouts', observation: 'Post-inflammatory hyperpigmentation noted on the chart.', defect: false },
        { id: 'sunburn', label: 'Sunburn from last weekend', observation: 'Shoulders and nose still red and tender.', defect: true },
      ],
      pointsEach: 3,
    },
    {
      kind: 'decide',
      id: 'acid-selection',
      title: 'Select the acid',
      prompt: 'A different client, cleared for treatment: oily, congested skin with blackheads and thickened texture, Fitzpatrick II. Which first-line peel choice fits?',
      objective: 'Match acid type and strength to skin condition and Fitzpatrick type',
      options: [
        'Salicylic acid (BHA) at a superficial strength — oil-soluble, it enters the pore and targets congestion',
        'A high-strength glycolic peel at low pH for maximum depth on a first visit',
        'A TCA peel — the strongest option gives the fastest result',
      ],
      correct: 0,
      hardFailOptions: [2],
      hardFailMessage:
        'TCA is a medium-depth peel outside a first-visit esthetics protocol — depth is earned by skin response across a series, never chosen for speed.',
      points: 12,
    },
    {
      kind: 'decide',
      id: 'fitzpatrick-call',
      title: 'The Fitzpatrick call',
      prompt: 'Your Fitzpatrick V client from the intake (now cleared of the other findings) wants the strongest peel you offer for her dark marks. What is the correct protocol?',
      objective: 'Match acid type and strength to skin condition and Fitzpatrick type',
      options: [
        'Give her the strongest — she asked for it and signed consent',
        'Start low and slow: superficial strengths, patch test first, strict SPF homecare — melanin-rich skin answers aggressive peeling with more pigmentation, not less',
        'Refuse all peels for Fitzpatrick V skin permanently',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'calculate',
      id: 'series-plan',
      title: 'Plan the series',
      prompt: 'A superficial peel series is 6 treatments spaced every 2 weeks. Over how many weeks does the full series run, from the first treatment to the last? Enter weeks.',
      objective: 'Plan a peel series with safe spacing and homecare rules',
      answer: 10,
      unit: 'weeks',
      tolerancePct: 1,
      points: 10,
      explanation:
        'Six treatments have five gaps between them: 5 × 2 weeks = 10 weeks from first to last. Spacing is recovery time — compressing the series stacks injury on unhealed skin.',
    },
    {
      kind: 'decide',
      id: 'timing-neutralize',
      title: 'Time and neutralize',
      prompt: 'The glycolic peel on the table must be neutralized to stop. Mid-application the client reports intense stinging and you see fast, uneven erythema with early frosting in one area. What do you do?',
      objective: 'Time the peel and neutralize according to its chemistry',
      options: [
        'Let it finish the planned time — stinging is normal and frosting means it is working',
        'Neutralize immediately and remove the peel, cool the skin, and document — client response overrides the planned clock every time',
        'Wipe only the frosting area and continue elsewhere',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'A peel is stopped by the skin\'s response, not by the timer. Frosting with intense stinging signals deeper-than-planned action; every second of delay is more injury.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'homecare-rules',
      title: 'Send her home right',
      prompt: 'The peel is complete and the skin is calm. Which homecare instruction set is correct for the next 7 days?',
      objective: 'Plan a peel series with safe spacing and homecare rules',
      options: [
        'Resume her retinoid and exfoliating scrub tomorrow to keep the peel working',
        'Gentle cleanser, moisturizer, and daily SPF; no retinoids, scrubs, waxing, or picking at flaking skin until the skin has fully settled',
        'No products at all for a week, including sunscreen',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Actives and abrasion on freshly peeled skin convert a controlled treatment into a chemical burn risk. Sunscreen is the one product that is never optional after a peel.',
      points: 12,
    },
  ],
  syllabusTopics: [
    { topic: 'Facial Techniques & Equipment Usage', coverage: 'full', note: 'Selection, timing, and neutralization are the exercise.' },
    { topic: 'Anatomy, Physiology & Skin Disorders', coverage: 'applied', note: 'Contraindication screening and Fitzpatrick reasoning are scored.' },
    { topic: 'Methods & Safety', coverage: 'full', note: 'Four of six steps are safety judgments with hard fails.' },
  ],
  instructions: [
    'Screen first — a contraindication found late is a service that should never have started.',
    'The clock never outranks the skin. Client response stops the peel.',
    'A choice that breaks a safety rule ends the attempt at zero, the same as it ends a real service.',
  ],
};
