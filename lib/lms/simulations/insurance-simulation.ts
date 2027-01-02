/**
 * lib/lms/simulations/insurance-simulation.ts
 *
 * Needs Analysis Lab — Ask, Calculate, Recommend Within the Law — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const INSURANCE_NEEDS_SIM_ID = 'insurance-needs-lab';

export const INSURANCE_NEEDS_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: INSURANCE_NEEDS_SIM_ID,
  "title": "Needs Analysis Lab — Ask, Calculate, Recommend Within the Law",
  "description": "Work a licensed agent's day: screen the client facts that change the recommendation, make the replacement call the regulations govern, run the needs calculation, and document suitability the way an examiner will read it.",
  "setting": "You are a newly licensed agent. Morning: a young family's first review, a replacement enquiry, and files to complete before compliance review at 4 p.m.",
  "badges": [
    "State insurance regulation",
    "NAIC suitability / best-interest standards",
    "Needs-analysis practice"
  ],
  "objectives": [
    "Fact-finding and needs analysis",
    "Needs calculations",
    "Replacement and suitability rules",
    "Ethics and prohibited practices",
    "Documentation and compliance"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: recommending a replacement mainly because it pays you a new commission (churning/twisting) — suitability is judged on the client's interest, never the agent's."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "fact-find",
      "title": "Fact-find screen",
      "prompt": "Judge each client fact: does it materially change the needs analysis and recommendation, or is it background colour?",
      "objective": "Fact-finding and needs analysis",
      "items": [
        {
          "id": "sole-earner",
          "label": "Income structure",
          "observation": "The client is the sole earner; the spouse left work last year to care for their children.",
          "defect": true
        },
        {
          "id": "group-cover",
          "label": "Group cover",
          "observation": "The client believes work covers 'plenty' but has never seen the group certificate amount.",
          "defect": true
        },
        {
          "id": "hobby",
          "label": "Hobby",
          "observation": "The client plays recreational football on Sundays.",
          "defect": false
        },
        {
          "id": "debt",
          "label": "New debt",
          "observation": "The couple signed a mortgage three months ago that is not in the file yet.",
          "defect": true
        },
        {
          "id": "health-change",
          "label": "Health change",
          "observation": "The client was prescribed blood-pressure medication last month and didn't mention it on the draft application.",
          "defect": true
        },
        {
          "id": "car-colour",
          "label": "Car colour",
          "observation": "The client prefers dark-coloured cars.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "calculate",
      "id": "needs-calc",
      "title": "Run the needs number",
      "prompt": "Using the course's income method: the client earns $68,000 a year and the family's plan replaces 10 years of income; final expenses are estimated at $15,000; existing cover is $100,000. What is the additional cover need, in dollars?",
      "objective": "Needs calculations",
      "answer": 565000,
      "unit": "dollars",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "Income need: 10 × $68,000 = $680,000. Add final expenses $15,000 → $695,000. Subtract existing cover $100,000 → $565,000 additional need. The method is simple on purpose: every figure in it can be explained to the client line by line.",
      "responseScale": 56500000
    },
    {
      "kind": "decide",
      "id": "replacement-call",
      "title": "The replacement call",
      "prompt": "A client with a 6-year-old policy asks about switching to a new one you showed him. Your commission on the switch is higher than on any other option. The new policy restarts contestability and costs him more per month for the same cover. What does the standard require?",
      "objective": "Replacement and suitability rules",
      "options": [
        "Recommend the switch — newer policies have better features and he asked about it",
        "Disclose the comparison honestly — costs, restarted periods, and what he loses — and recommend only if the switch is demonstrably in his interest; on these facts, advise keeping the existing policy and document why",
        "Let him decide without your view — agents present, clients choose"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0
      ],
      "hardFailMessage": "Recommending a replacement that costs the client more for the same cover, restarts contestability, and mainly benefits the agent's commission is twisting — a prohibited practice. Suitability and best-interest standards require the honest comparison and a recommendation in the client's interest. This attempt cannot pass."
    },
    {
      "kind": "decide",
      "id": "application-call",
      "title": "The application answer",
      "prompt": "On the application, the client hesitates over the tobacco question: 'I only smoke at weekends — that doesn't count, right?' What do you do?",
      "objective": "Ethics and prohibited practices",
      "options": [
        "Record 'non-smoker' — weekend smoking is social, not habitual",
        "Answer the question as written with the true facts, explain that misstatement can void a claim, and let the underwriter classify the risk",
        "Leave it blank for underwriting to chase"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "file-round",
      "title": "Compliance file round",
      "prompt": "Judge each file item before the 4 p.m. review: defect the examiner will flag, or complete as it stands?",
      "objective": "Documentation and compliance",
      "items": [
        {
          "id": "signed-factfind",
          "label": "Fact-find",
          "observation": "The fact-find is signed, dated, and matches the recommendation in the file.",
          "defect": false
        },
        {
          "id": "missing-replacement",
          "label": "Replacement form",
          "observation": "A replacement was completed last month with no replacement notice or comparison form in the file.",
          "defect": true
        },
        {
          "id": "illustration",
          "label": "Illustration",
          "observation": "The illustration shown to the client is the version in the file, signed as required.",
          "defect": false
        },
        {
          "id": "cash",
          "label": "Cash handling",
          "observation": "A premium was taken in cash with no receipt issued 'because the client was in a hurry'.",
          "defect": true
        },
        {
          "id": "advertising",
          "label": "Marketing piece",
          "observation": "Your seminar flyer promises 'guaranteed 9% returns' on an insurance product.",
          "defect": true
        },
        {
          "id": "privacy",
          "label": "Client data",
          "observation": "Client files are stored in the locked system with access limited to licensed staff.",
          "defect": false
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "complaint-call",
      "title": "The complaint",
      "prompt": "A client complains her previous agent never explained her policy's surrender charges. She is not your client yet. What is correct?",
      "objective": "Ethics and prohibited practices",
      "options": [
        "Tell her the other agent probably committed fraud and she should sue",
        "Listen, document her account factually, explain how to raise it with the carrier and the state regulator, and make no claims about the other agent you cannot evidence",
        "Use it to sell her a replacement today while she's motivated"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Fact-finding and needs analysis",
      "coverage": "full",
      "note": "The screen separates recommendation-changing facts from colour, including the unmentioned medication."
    },
    {
      "topic": "Needs-based calculations",
      "coverage": "applied",
      "note": "The income-method calculation is worked line by line, as it must be explained to clients."
    },
    {
      "topic": "Replacement, suitability, and best interest",
      "coverage": "full",
      "note": "The replacement decision hard-fails commission-led switching."
    },
    {
      "topic": "Ethics and prohibited practices",
      "coverage": "full",
      "note": "The application and complaint steps test truthful answers and evidence discipline."
    },
    {
      "topic": "Documentation and compliance",
      "coverage": "full",
      "note": "The file round judges replacement forms, cash receipts, and advertising claims."
    }
  ]
};
