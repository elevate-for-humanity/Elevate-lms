/**
 * lib/lms/simulations/reentry-simulation.ts
 *
 * Reentry Navigation Lab — Plan, Prioritise, and Keep the Trust — hands-on scenario simulation built on the generic
 * scenario engine (lib/lms/scenario-simulation.ts), authored for the
 * Jan 2, 2027 every-published-course simulation build-out. Stored at
 * course_lessons.content_json.experience.simulation and scored
 * server-side through the learner interactions API.
 */
import {
  SCENARIO_SIMULATOR_KEY,
  type ScenarioSimulationConfig,
} from '@/lib/lms/scenario-simulation';

export const REENTRY_NAVIGATION_SIM_ID = 'reentry-navigation-lab';

export const REENTRY_NAVIGATION_SIMULATION: ScenarioSimulationConfig = {
  simulator: SCENARIO_SIMULATOR_KEY,
  simId: REENTRY_NAVIGATION_SIM_ID,
  "title": "Reentry Navigation Lab — Plan, Prioritise, and Keep the Trust",
  "description": "Work a reentry specialist's week: triage a returning citizen's first-week needs by what unblocks everything else, make the confidentiality call, run the supervision-timeline math, and build a plan the client actually owns.",
  "setting": "Your new client comes home Friday after six years inside. He has a parole appointment Monday, no ID, a sister's couch for two weeks, and a warehouse job lead that needs documents he doesn't have.",
  "badges": [
    "Reentry best practice",
    "Trauma-informed practice",
    "Community supervision basics"
  ],
  "objectives": [
    "Needs triage and sequencing",
    "Confidentiality and boundaries",
    "Timeline and requirements math",
    "Employment and housing navigation",
    "Documentation and trust"
  ],
  "instructions": [
    "One choice in this lab scores 0 outright: sharing a client's record or status with an employer, landlord, or family member without his written consent because 'it would help him' — his information moves only with his consent or a legal duty."
  ],
  "steps": [
    {
      "kind": "inspect",
      "id": "first-week",
      "title": "First-week needs triage",
      "prompt": "Judge each first-week item: must it be sequenced into week one because everything else depends on it, or can it be scheduled later without blocking him?",
      "objective": "Needs triage and sequencing",
      "items": [
        {
          "id": "id",
          "label": "State ID",
          "observation": "Obtaining a state ID — required by the employer, the bank, and most housing applications.",
          "defect": true
        },
        {
          "id": "parole-appt",
          "label": "Supervision appointment",
          "observation": "The Monday parole check-in, with transport planned and the address confirmed.",
          "defect": true
        },
        {
          "id": "gym",
          "label": "Gym membership",
          "observation": "Signing up for a gym he mentioned wanting 'eventually'.",
          "defect": false
        },
        {
          "id": "meds",
          "label": "Medication bridge",
          "observation": "A 30-day bridge for his prescribed medication, which runs out Sunday.",
          "defect": true
        },
        {
          "id": "reunion",
          "label": "Family reunion",
          "observation": "Planning a large family reunion event for next month.",
          "defect": false
        },
        {
          "id": "phone",
          "label": "Phone access",
          "observation": "A working phone with the supervision office, your office, and his sister's numbers saved.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "consent-call",
      "title": "The helpful disclosure",
      "prompt": "The warehouse manager says: 'Just tell me what he was in for, so I know what I'm dealing with — it'll stay between us and it helps his chances.' The client hasn't consented. What do you do?",
      "objective": "Confidentiality and boundaries",
      "options": [
        "Tell him — employment is the priority and honesty builds employer trust",
        "Decline to share his record: explain what you can verify with his consent (work readiness, your programme's support), and offer to get his written consent for anything beyond that",
        "Tell him it was 'nothing serious' to smooth it over"
      ],
      "correct": 1,
      "points": 10,
      "hardFailOptions": [
        0,
        2
      ],
      "hardFailMessage": "A client's history is his to disclose. 'Between us' sharing without consent breaks confidentiality law and practice, and a minimising summary is both a disclosure and a misrepresentation. Consent first, or the answer is a professional no. This attempt cannot pass."
    },
    {
      "kind": "calculate",
      "id": "timeline-math",
      "title": "Supervision timeline",
      "prompt": "Supervision requires check-ins every 2 weeks for the first 6 months (26 weeks). How many check-ins is that in the first 6 months?",
      "objective": "Timeline and requirements math",
      "answer": 13,
      "unit": "check-ins",
      "tolerancePct": 1,
      "points": 10,
      "explanation": "26 weeks ÷ 2 = 13 check-ins. Sequencing a client's calendar starts with the non-negotiable dates counted correctly — missed check-ins are violations, not diary mishaps."
    },
    {
      "kind": "decide",
      "id": "plan-ownership-call",
      "title": "The plan he didn't write",
      "prompt": "You draft a strong plan — job, classes, curfew routine — and he nods along silently, agreeing to everything in four minutes. What does best practice say?",
      "objective": "Documentation and trust",
      "options": [
        "File it — agreement is agreement, and the plan is solid",
        "Slow down: a plan he didn't shape won't survive week two. Rebuild it with his priorities first, his words for the goals, and steps small enough to win early",
        "Ask him to sign it now and discuss changes at the first check-in"
      ],
      "correct": 1,
      "points": 10
    },
    {
      "kind": "inspect",
      "id": "navigation-round",
      "title": "Navigation round",
      "prompt": "Judge each navigation action: sound practice, or defect that will cost the client?",
      "objective": "Employment and housing navigation",
      "items": [
        {
          "id": "warm-intro",
          "label": "Warm introduction",
          "observation": "You introduce him in person to the employer contact rather than sending him in alone with a name.",
          "defect": false
        },
        {
          "id": "address-use",
          "label": "Address use",
          "observation": "His applications use his sister's address with her knowledge and agreement while he is staying there.",
          "defect": false
        },
        {
          "id": "record-surprise",
          "label": "Record surprise",
          "observation": "You send him to a landlord without preparing him for the background-check conversation or your support letter.",
          "defect": true
        },
        {
          "id": "benefits-cliff",
          "label": "Benefits check",
          "observation": "Nobody checked whether the warehouse hours change his benefits, and his first full payday is next week.",
          "defect": true
        },
        {
          "id": "transport-plan",
          "label": "Transport",
          "observation": "The bus route and fare for the job are ridden once together before his first shift.",
          "defect": false
        },
        {
          "id": "expired-cert",
          "label": "Expired document",
          "observation": "His forklift certificate expired during incarceration and the plan lists it as current.",
          "defect": true
        }
      ],
      "pointsEach": 3
    },
    {
      "kind": "decide",
      "id": "setback-call",
      "title": "The setback",
      "prompt": "In week three he misses a check-in after his sister asks him to move out with two days' notice. He calls you the next morning, panicked. What is the specialist's response?",
      "objective": "Documentation and trust",
      "options": [
        "Tell him the violation is his problem now — consequences teach",
        "Act on both fronts the same day: contact the supervision officer with the facts and the housing emergency before they hear it elsewhere, and start emergency housing options with him — honesty early is what trust with both sides is for",
        "Advise him to say nothing and hope the officer doesn't notice"
      ],
      "correct": 1,
      "points": 10
    }
  ],
  "syllabusTopics": [
    {
      "topic": "Reentry needs assessment and sequencing",
      "coverage": "full",
      "note": "The triage separates ID, supervision, and medication bridges from deferrable wants."
    },
    {
      "topic": "Confidentiality, consent, and boundaries",
      "coverage": "full",
      "note": "The employer disclosure hard-fails unconsented sharing."
    },
    {
      "topic": "Supervision requirements and timelines",
      "coverage": "applied",
      "note": "The check-in calculation counts a real supervision cadence."
    },
    {
      "topic": "Employment and housing navigation",
      "coverage": "full",
      "note": "The round judges warm introductions, benefits checks, and document honesty."
    },
    {
      "topic": "Client-owned planning and setback response",
      "coverage": "full",
      "note": "Both closing steps test plans the client owns and early, honest escalation."
    }
  ]
};
