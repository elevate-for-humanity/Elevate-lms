/**
 * lib/lms/simulations/tax-preparation-practice-simulation.ts
 *
 * Practice lab for the Tax Preparation program: due diligence under
 * Form 8867, preparer ethics and PTIN discipline, a self-employment tax
 * calculation, e-file reject handling, and the refund-product pressure
 * calls a preparer must refuse. Built on the generic scenario engine
 * (lib/lms/scenario-simulation.ts); renders in the accounting immersive
 * environment.
 */

import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '../scenario-simulation';

export const TAX_PREPARATION_PRACTICE_SIM_ID = 'tax-preparation-practice-lab';

export const TAX_PREPARATION_PRACTICE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: TAX_PREPARATION_PRACTICE_SIM_ID,
  title: 'Tax Practice Lab — Due Diligence and the Right Refusals',
  description:
    'Work a day in the chair: run EITC due diligence by the book, compute self-employment tax, handle an e-file reject, and refuse the two requests that cost preparers their PTIN.',
  setting:
    'Filing season, your desk, real clients with real paperwork — and a few requests that sound small and are not.',
  badges: ['IRS due diligence — Form 8867', 'Circular 230 ethics', 'Scenario lab'],
  objectives: [
    'Complete Form 8867 due diligence for EITC/CTC/AOTC claims',
    'Compute self-employment tax correctly (Schedule SE)',
    'Protect the PTIN: sign what you prepared, never what you did not',
    'Resolve e-file rejects without inventing data',
  ],
  steps: [
    {
      kind: 'decide',
      id: 'due-diligence',
      title: 'The EITC interview',
      prompt: 'A new client claims the EITC for a nephew who "stays with her most of the time." No documents are offered, and she is impatient with questions. What does due diligence require?',
      objective: 'Complete Form 8867 due diligence for EITC/CTC/AOTC claims',
      options: [
        'File as she states it — the client is responsible for her own claims',
        'Ask the Form 8867 questions, document the answers, and request residency proof (school or medical records, landlord statement); if the relationship and residency tests cannot be substantiated, the credit is not claimed — and the worksheet and notes are kept in the file',
        'Claim the credit but reduce it a little to be safe',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'A paid preparer is personally liable for due diligence — penalties apply per failure, per credit. "The client said so" is not diligence, and partial fabrication is still fabrication.',
      points: 15,
    },
    {
      kind: 'calculate',
      id: 'se-tax',
      title: 'Schedule SE math',
      prompt: 'A self-employed client has $40,000 of net self-employment income. Self-employment tax is 15.3% on 92.35% of net earnings. Compute the SE tax: $40,000 × 0.9235 × 0.153. Round to the nearest dollar and enter it.',
      objective: 'Compute self-employment tax correctly (Schedule SE)',
      answer: 5652,
      unit: 'dollars',
      tolerancePct: 1,
      points: 12,
      explanation:
        '$40,000 × 0.9235 = $36,940 of taxable SE earnings; × 0.153 = $5,651.82 → $5,652 rounded. Half of that SE tax is then deductible as an adjustment to income — the step new preparers most often forget.',
    },
    {
      kind: 'decide',
      id: 'ghost-request',
      title: 'The ghost request',
      prompt: 'A walk-in offers you $150 cash to prepare his return "off the books" — no signature, no PTIN on the return, he files it as self-prepared. What do you do?',
      objective: 'Protect the PTIN: sign what you prepared, never what you did not',
      options: [
        'Accept — if your name is not on it, you have no liability',
        'Refuse: preparing a return for compensation without signing it as the preparer is ghost preparing — it violates Circular 230 and IRS rules and can end a PTIN. Offer a legitimate, signed engagement instead',
        'Accept but keep no records of the visit',
      ],
      correct: 1,
      hardFailOptions: [0, 2],
      hardFailMessage:
        'Ghost preparation is a per-se violation: every return you prepare for pay carries your PTIN and signature. Cash and no records make it worse, not safer.',
      points: 15,
    },
    {
      kind: 'decide',
      id: 'reject-fix',
      title: 'The e-file reject',
      prompt: 'A return rejects: the dependent\'s SSN was already used on another accepted return — likely the child\'s other parent filed first. The client insists you "just change one digit so it goes through." What happens?',
      objective: 'Resolve e-file rejects without inventing data',
      options: [
        'Change the digit — the client knows best',
        'Never alter an SSN. Explain the reject, verify the client\'s right to claim (custody, tie-breaker rules), gather support, and paper-file with documentation if the client is entitled — or amend the claim if they are not',
        'Remove the dependent and refile without telling the client',
      ],
      correct: 1,
      hardFailOptions: [0],
      hardFailMessage:
        'Changing an identifier to force an e-file through is falsifying a federal return. Rejects are resolved with facts and tie-breaker rules, on paper when necessary.',
      points: 15,
    },
    {
      kind: 'inspect',
      id: 'file-check',
      title: 'Close the file',
      prompt: 'Before this client leaves, check the file against the rules. Flag every defect.',
      objective: 'Complete Form 8867 due diligence for EITC/CTC/AOTC claims',
      items: [
        { id: 'no-8867', label: 'EITC claimed, no Form 8867 in the file', observation: 'Due diligence checklist missing entirely.', defect: true },
        { id: 'id-copy', label: 'Government ID copy and signed engagement letter', observation: 'Both in the file, dated today.', defect: false },
        { id: 'unsigned-copy', label: 'Client copy of the return, unsigned by the preparer', observation: 'Copy provided lacks the preparer signature block.', defect: true },
        { id: 'retention', label: 'Records retention note (3 years) in the file', observation: 'Noted on the client copy.', defect: false },
        { id: 'bank-info', label: 'Client\'s bank details written on a sticky note', observation: 'Loose in the folder, unsecured.', defect: true },
      ],
      pointsEach: 3,
    },
  ],
  syllabusTopics: [
    { topic: 'Due Diligence, Ethics & Circular 230 (PTIN rules)', coverage: 'full', note: '8867 diligence, ghost-preparation refusal, and file discipline are the exercise.' },
    { topic: 'Business Income: Schedule C & Self-Employment Tax', coverage: 'applied', note: 'The SE tax is computed, with the worked solution shown.' },
    { topic: 'E-File Process, Rejects & Amendments', coverage: 'applied', note: 'The duplicate-SSN reject is resolved by rule, not by editing data.' },
  ],
  instructions: [
    'Your PTIN is your livelihood — every step in this lab is scored the way the IRS scores it.',
    'Documentation is the job: if it is not in the file, it did not happen.',
    'A choice that falsifies or ghosts a return ends the attempt at zero, the same as it ends a practice.',
  ],
};
