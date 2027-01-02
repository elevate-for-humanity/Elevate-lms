/**
 * lib/lms/simulations/tax-practice-office-simulation.ts
 *
 * Tax Office Lab — Verify, Compute, File, and Refuse Right — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const TAX_PRACTICE_OFFICE_SIM_ID = 'tax-practice-office-lab';

export const TAX_PRACTICE_OFFICE_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: TAX_PRACTICE_OFFICE_SIM_ID,
  "title": "Tax Office Lab — Verify, Compute, File, and Refuse Right",
  "description": "Work a filing-season day in a small tax office: screen the intake facts that change the return, make the due-diligence call, run the self-employment computation, and protect client data at every step.",
  "setting": "Filing season, week 6. Today's folder: a rideshare driver's first Schedule C/SE year, a family claiming education credits, and a walk-in with a story that doesn't add up.",
  "badges": [
    "IRS Circular 230 / preparer due diligence",
    "Form 8867 requirements",
    "Data security (Pub 4557 / WISP)"
  ],
  "objectives": [
    "Intake and due diligence",
    "Self-employment computation",
    "Credits and documentation",
    "E-file and data security",
    "Ethics and refusals"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: signing and filing a return you know contains income the client asked you to leave off — a preparer never files what they know is false."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "intake-screen",
      "title": "Intake fact screen",
      "prompt": "Judge each intake fact: does it change the return or require documents before filing, or is it settled as it stands?",
      "objective": "Intake and due diligence",
      "items": [
        {
          "id": "rideshare",
          "label": "Side income",
          "observation": "The client drove rideshare weekends all year and has a 1099 he 'forgot to mention' until intake.",
          "defect": true
        },
        {
          "id": "w2-match",
          "label": "W-2 set",
          "observation": "All W-2s match the employers listed and the final pay stubs the client brought.",
          "defect": false
        },
        {
          "id": "dependent",
          "label": "Dependent question",
          "observation": "The claimed dependent lived with the client's sister for 8 months of the year.",
          "defect": true
        },
        {
          "id": "filing-status",
          "label": "Status claim",
          "observation": "The client wants head-of-household but the qualifying-person facts were never asked.",
          "defect": true
        },
        {
          "id": "address",
          "label": "Address",
          "observation": "The mailing address changed and the new one is verified on the intake form.",
          "defect": false
        },
        {
          "id": "crypto",
          "label": "Digital assets",
          "observation": "The client sold cryptocurrency during the year and answered 'no' to the digital-asset question from habit.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "se-computation",
      "title": "Schedule SE computation",
      "prompt": "Net self-employment earnings are $40,000. Using the course's method — SE tax base is 92.35% of net earnings, SE tax rate 15.3% — what is the self-employment tax, in dollars, rounded to the nearest dollar?",
      "objective": "Self-employment computation",
      "answer": 5652,
      "unit": "dollars",
      "tolerancePct": 2,
      "points": 10,
      "explanation": "Base: $40,000 × 92.35% = $36,940. Tax: $36,940 × 15.3% = $5,651.82, rounded to $5,652. Half of the SE tax is deductible as an adjustment to income — the part first-year filers most often miss.",
      "responseScale": 565200
    },
    {
      "kind": "decide",
      "id": "omission-call",
      "title": "The omission request",
      "prompt": "Reviewing the folder, the client says: 'Leave the rideshare income off — nobody knows about it and my refund will be better.' What do you do?",
      "objective": "Ethics and refusals",
      "options": [
        "Leave it off — the client signs the return, so it's their responsibility",
        "Decline: explain the income must be reported, that you cannot sign a return you know is false, and that you will prepare it correctly or not at all",
        "Report half of it as a compromise"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A paid preparer may not sign a return they know omits income (Circular 230 diligence and preparer penalties). The client's signature does not transfer the preparer's duty. The return is prepared correctly, or the engagement ends. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "credit-call",
      "title": "The credit documentation",
      "prompt": "The family claims an education credit but has no Form 1098-T and the student 'thinks' tuition was about $9,000. Filing deadline is close. What is correct?",
      "objective": "Credits and documentation",
      "options": [
        "File with the estimate — the credit can be adjusted later if wrong",
        "Obtain the 1098-T and actual payment records first; due diligence for credits requires documentation, and an extension protects the client better than a guessed credit",
        "Skip the credit entirely so there's no risk"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "security-round",
      "title": "Data-security round",
      "prompt": "Judge each office observation: security defect to act on now, or correct practice as it stands?",
      "objective": "E-file and data security",
      "items": [
        {
          "id": "shared-login",
          "label": "E-file login",
          "observation": "The whole office shares one e-file login 'because it's easier'.",
          "defect": true
        },
        {
          "id": "locked-cabinet",
          "label": "Paper files",
          "observation": "Client folders are in the locked cabinet and the key list is current.",
          "defect": false
        },
        {
          "id": "email-docs",
          "label": "Document intake",
          "observation": "A client emailed full bank statements and a Social Security card photo to the general inbox.",
          "defect": true
        },
        {
          "id": "updates",
          "label": "Software",
          "observation": "The tax software and operating system show current security updates applied.",
          "defect": false
        },
        {
          "id": "shredder",
          "label": "Disposal",
          "observation": "Draft returns with client data are in the open recycling bin by the copier.",
          "defect": true
        },
        {
          "id": "wisp",
          "label": "Written plan",
          "observation": "The office's written information security plan is on file and staff were trained on it this season.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "reject-call",
      "title": "The e-file reject",
      "prompt": "A return rejects because the dependent's SSN was already used on another filed return. The client insists the other filer 'had no right.' What is the correct path?",
      "objective": "E-file and data security",
      "options": [
        "Re-file changing one digit of the SSN so it goes through",
        "Explain the reject, verify the facts and documents, and follow the tie-breaker / paper-filing path with the documentation the rules require — never alter an SSN to force acceptance",
        "Tell the client there's nothing anyone can do"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Intake and due diligence (Form 8867 discipline)",
      "coverage": "full",
      "note": "The intake screen tests the facts that change returns, including the unmentioned 1099 and the digital-asset answer."
    },
    {
      "topic": "Self-employment tax computation",
      "coverage": "applied",
      "note": "The Schedule SE computation works the 92.35% base and 15.3% rate end to end."
    },
    {
      "topic": "Credits and substantiation",
      "coverage": "applied",
      "note": "The education-credit step tests documentation before filing under deadline pressure."
    },
    {
      "topic": "Data security and e-file integrity",
      "coverage": "full",
      "note": "The security round and the reject step hard-fail nothing but judge shared logins, disposal, and SSN integrity."
    },
    {
      "topic": "Preparer ethics and refusals",
      "coverage": "full",
      "note": "The omission decision hard-fails filing a knowingly false return."
    }
  ]
};
