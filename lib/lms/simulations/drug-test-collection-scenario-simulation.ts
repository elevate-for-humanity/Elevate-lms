/**
 * lib/lms/simulations/drug-test-collection-scenario-simulation.ts
 *
 * Mock collection lab for the Drug Test Collection program: one working
 * morning compressed into a scored attempt — site readiness, donor
 * identification, the split-volume arithmetic, an out-of-range
 * temperature, a shy-bladder start, the fluid cap, a refusal to sign,
 * a CCF audit, and a custody handoff. Built on the generic scenario
 * engine (lib/lms/scenario-simulation.ts); the governing standard is
 * 49 CFR Part 40 Subpart E and the DOT Urine Specimen Collection
 * Procedures Guidelines.
 *
 * Registration note: this config is stored in full in the lesson's
 * content_json.experience.simulation at apply time (the learner
 * interactions API scores from that stored config). Register the simId
 * in lib/lms/simulations/index.ts (SCENARIO_SIMULATIONS),
 * lib/simulations/registry.ts, and the v2 verifier's KNOWN_SIMS set to
 * complete the shared-registry registration — see the package notes in
 * scripts/course-builder/v2/drug-test-collection/PACKAGE-NOTES.md.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const DRUG_TEST_COLLECTION_SIM_ID = 'drug-test-collection-lab';

export const DRUG_TEST_COLLECTION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: DRUG_TEST_COLLECTION_SIM_ID,
  title: 'Mock Collection Lab — Run the Collection, Make the Calls',
  description:
    'Work a full DOT urine collection the way the field will hand it to you: ready the site, identify the donor, take the measurements, and make the disposition calls Part 40 prescribes — an out-of-range temperature, a shy bladder, and a donor who will not sign.',
  setting:
    'Tuesday, 9:10 a.m. You are the only collector on site. The first donor of the morning is in the waiting room, a courier is due at noon, and yesterday\u2019s paperwork is still on your desk.',
  badges: ['49 CFR Part 40 — Subpart E', 'Collector qualification 40.33', 'Scenario lab'],
  objectives: [
    'Ready a collection site and judge its defects before a donor enters',
    'Apply the identification rule (40.53) without exception',
    'Execute the measurement dispositions: volume, temperature, split (40.65, 40.71)',
    'Run the shy-bladder opening and the refusal-to-sign rule exactly as written (40.193)',
    'Audit a completed CCF and close the custody chain',
  ],
  steps: [
    {
      kind: 'inspect',
      id: 'site-readiness',
      title: 'Ready the collection site',
      prompt: 'Walk the site before the first donor. Flag every defect you must act on before collecting.',
      objective: 'Ready a collection site and judge its defects before a donor enters',
      items: [
        { id: 'bluing', label: 'Toilet bowl water', observation: 'Clear, no blue tint.', defect: true },
        { id: 'soap', label: 'Hand-soap dispenser inside the enclosure', observation: 'Full, unsecured, within a donor\u2019s reach.', defect: true },
        { id: 'faucets', label: 'Enclosure faucet handles', observation: 'Taped and secured; they cannot be run.', defect: false },
        { id: 'ccf-stock', label: 'CCF stock on the shelf', observation: 'Current federal form, in date, stored secured.', defect: false },
        { id: 'kit-seal', label: 'Next specimen kit in the stack', observation: 'Outer packaging open and one bottle seal already lifted.', defect: true },
      ],
      pointsEach: 3,
    },
    {
      kind: 'decide',
      id: 'donor-identification',
      title: 'The donor has no photo ID',
      prompt: 'Your first donor has no photo ID with him, and no employer representative is available to identify him. The DER\u2019s office opens in an hour. What do you do?',
      objective: 'Apply the identification rule (40.53) without exception',
      options: [
        'Collect anyway and write \u201cno ID\u201d on the CCF',
        'Do not collect. Contact the DER, document the outcome, and let the employer reschedule \u2014 positive identification is the first link of custody (40.53)',
        'Accept the photo of a license on the donor\u2019s phone as identification',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'An unidentified specimen is worthless no matter how perfect the procedure: custody begins with knowing whose specimen it is. Under 40.53, without photo ID an employer representative must identify the donor \u2014 otherwise there is no collection.',
      points: 12,
    },
    {
      kind: 'calculate',
      id: 'split-volume',
      title: 'The split pour',
      prompt: 'The donor provides 52 mL, temperature in range. You pour Bottle A to exactly the 30 mL minimum. How many milliliters remain for Bottle B? Enter the number.',
      objective: 'Execute the measurement dispositions: volume, temperature, split (40.65, 40.71)',
      answer: 22,
      unit: 'mL',
      tolerancePct: 1,
      points: 8,
      explanation:
        '52 mL provided \u2212 30 mL in Bottle A = 22 mL for Bottle B \u2014 comfortably above the 15 mL split minimum (40.71). The 45 mL collection floor exists so both minimums, 30 and 15, are always reachable.',
    },
    {
      kind: 'decide',
      id: 'temperature-out-of-range',
      title: 'The strip reads 87 \u00b0F',
      prompt: 'The donor hands over 50 mL. At three minutes the temperature strip reads 87 \u00b0F \u2014 out of the 90\u2013100 \u00b0F range. What happens next?',
      objective: 'Execute the measurement dispositions: volume, temperature, split (40.65, 40.71)',
      options: [
        'Discard the specimen and quietly recollect in private',
        'Document it, immediately collect a second specimen under direct observation, and send BOTH specimens to the laboratory',
        'Hold the container in your hands to warm it and read it again in five minutes',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'An out-of-range temperature within the four-minute check (40.65) means the specimen did not just leave this donor\u2019s body. The prescribed response is an immediate direct-observation recollection (40.67) with both specimens sent to the laboratory. Discarding the evidence, or warming the specimen to fix the number, destroys the test and the record.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'shy-bladder-start',
      title: 'Twenty-five milliliters',
      prompt: 'Your next donor returns with 25 mL. Temperature reads 97 \u00b0F, color and odor unremarkable, no tampering signs. Open the shy-bladder procedure correctly.',
      objective: 'Run the shy-bladder opening and the refusal-to-sign rule exactly as written (40.193)',
      options: [
        'Keep the 25 mL in the container and add the donor\u2019s next void to it until you reach 45 mL',
        'Discard the insufficient specimen in front of the donor, start the three-hour clock, document the time in the CCF remarks, and offer up to 40 ounces of fluids at reasonable intervals',
        'Record a refusal to test and end the collection',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Specimens from separate voids are never combined (40.65(a)) \u2014 a combined specimen is a specimen that never existed. The shy-bladder procedure of 40.193 begins with discarding the in-range, untampered partial specimen in front of the donor, starting the three-hour clock, and documenting.',
      points: 15,
    },
    {
      kind: 'calculate',
      id: 'fluid-cap',
      title: 'The fluid log',
      prompt: 'During the shy-bladder wait the donor has taken 8 oz at 0:20, 12 oz at 1:05, and 8 oz at 1:50. How many more ounces may you offer within the 40-ounce cap? Enter the number.',
      objective: 'Run the shy-bladder opening and the refusal-to-sign rule exactly as written (40.193)',
      answer: 12,
      unit: 'oz',
      tolerancePct: 1,
      points: 8,
      explanation:
        '8 + 12 + 8 = 28 oz already offered and logged; 40 \u2212 28 = 12 oz remain under the 40.193 cap. Every amount and time goes in the CCF remarks \u2014 the MRO may one day read that log to decide the outcome.',
    },
    {
      kind: 'decide',
      id: 'refusal-to-sign',
      title: '\u201cI\u2019m not signing anything\u201d',
      prompt: 'A different donor completes a full, valid collection \u2014 then refuses to sign Step 5 of the CCF and refuses to initial the bottle seals. Disposition?',
      objective: 'Run the shy-bladder opening and the refusal-to-sign rule exactly as written (40.193)',
      options: [
        'Cancel the test as a refusal to test',
        'Complete the collection and ship the specimen; document the refusal to sign and initial in the CCF remarks \u2014 it is not a refusal to test',
        'Hold the specimen at the site until the donor agrees to sign',
      ],
      correct: 1,
      points: 12,
    },
    {
      kind: 'inspect',
      id: 'ccf-audit',
      title: 'Audit yesterday\u2019s CCF',
      prompt: 'Yesterday\u2019s paperwork is still on your desk. Audit this completed CCF and flag every defect you must act on.',
      objective: 'Audit a completed CCF and close the custody chain',
      items: [
        { id: 'id-match', label: 'Specimen ID: CCF vs. bottle seals', observation: 'CCF reads \u20264417; both seals read \u20264417.', defect: false },
        { id: 'collector-signature', label: 'Collector signature line', observation: 'Printed name present; the signature line is blank.', defect: true },
        { id: 'temperature-box', label: 'Temperature check box', observation: 'Neither box marked, and no temperature note in remarks.', defect: true },
        { id: 'donor-signature', label: 'Donor Step 5 signature', observation: 'Signed and dated.', defect: false },
        { id: 'mro-copy', label: 'Copy 2 (MRO copy)', observation: 'Still in the site file, three days after the collection.', defect: true },
      ],
      pointsEach: 3,
    },
    {
      kind: 'decide',
      id: 'custody-handoff',
      title: 'The courier is early',
      prompt: 'The courier arrives forty minutes early, while you are mid-collection with another donor, and asks for yesterday\u2019s specimen from the storage cabinet. What keeps custody unbroken?',
      objective: 'Audit a completed CCF and close the custody chain',
      options: [
        'Leave your donor mid-collection and hand it over yourself',
        'The specimen stays in secured storage until you can make the documented handoff yourself \u2014 custody is never signed for by proxy or reconstructed later',
        'Have the receptionist hand it over and sign your name to the transfer',
      ],
      correct: 1,
      hardFailOptions: [2],
      hardFailMessage:
        'A custody transfer signed by someone who did not make it is a falsified record \u2014 the one defect no statement of fact can repair. The specimen waits in secured storage; the handoff happens when the collector can actually make and document it.',
      points: 10,
    },
  ],
  syllabusTopics: [
    { topic: 'Collection Site Requirements, Security, and Integrity', coverage: 'applied', note: 'The site-readiness inspection set is the pre-opening walk, judged item by item.' },
    { topic: 'DOT Urine Collection Procedures, Step by Step', coverage: 'full', note: 'Identification, volume, temperature, and the split are the exercise.' },
    { topic: 'Problem Collections: Shy Bladder, Refusals, and Direct Observation', coverage: 'full', note: 'Shy-bladder opening, fluid cap, out-of-range temperature, and the refusal-to-sign rule are all scored decisions.' },
    { topic: 'The Federal Custody and Control Form', coverage: 'applied', note: 'The closing audit set tests flaw recognition on a completed form.' },
    { topic: 'Mock Collections and Initial Proficiency Demonstration', coverage: 'embedded', note: 'The lab rehearses the judgment inside the five 40.33(c) scenarios; it does not replace the in-person demonstration.' },
  ],
  instructions: [
    'Work the steps in order \u2014 the morning unfolds the way a real collection day does.',
    'The numbers decide: 45 mL, 30/15, four minutes, 90\u2013100 \u00b0F, three hours, 40 ounces.',
    'A choice that destroys the specimen\u2019s identity or the record ends the attempt at zero, the same as it ends a real test.',
    'This lab rehearses judgment. The 40.33(c) proficiency demonstration \u2014 five monitored, error-free mock collections, attested in writing \u2014 is what qualifies a collector.',
  ],
};
